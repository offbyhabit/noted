package aiworkspace

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"noted/internal/localai"
	"noted/internal/retrieval"
	"noted/internal/storage"
)

type turn struct {
	request Request
	plan    localai.ChatPlan
	user    *Message
	answer  Message
	history []localai.Message
}

func (s *Service) Generate(ctx context.Context, owner, id string, request Request, emit Emit) error {
	if !storage.ValidID(request.RequestID) || (request.RetryID != "" && !storage.ValidID(request.RetryID)) {
		return ErrInput
	}
	request.Text = strings.TrimSpace(request.Text)
	if request.RetryID == "" && !validText(request.Text) || request.RetryID != "" && request.Text != "" {
		return ErrInput
	}
	if _, err := fetchConversation(ctx, s.db, owner, id, false); err != nil {
		return err
	}
	plan, err := s.providerPlan(ctx, owner, request.Selection)
	if err != nil {
		return err
	}
	request.Model = plan.Model
	current, err := s.begin(ctx, owner, id, request, plan)
	if err != nil {
		return err
	}
	return s.runTurn(ctx, owner, id, current, emit)
}

func (s *Service) begin(ctx context.Context, owner, id string, request Request, plan localai.ChatPlan) (turn, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return turn{}, err
	}
	defer tx.Rollback()
	c, err := fetchConversation(ctx, tx, owner, id, true)
	if err != nil {
		return turn{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE ai_messages SET state='stopped',lease_until=NULL
		WHERE owner=$1 AND conversation=$2 AND state='streaming' AND lease_until<=now()`, owner, id); err != nil {
		return turn{}, err
	}
	var latestID, state string
	var ordinal int
	err = tx.QueryRowContext(ctx, `SELECT id,state,ordinal FROM ai_messages WHERE owner=$1 AND conversation=$2
		ORDER BY ordinal DESC LIMIT 1`, owner, id).Scan(&latestID, &state, &ordinal)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return turn{}, err
	}
	if state == "streaming" || request.RetryID != "" && latestID != request.RetryID || ordinal >= maxTurns*3 {
		return turn{}, ErrConflict
	}
	var duplicate bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ai_messages WHERE owner=$1 AND conversation=$2 AND id=$3)`,
		owner, id, request.RequestID).Scan(&duplicate); err != nil {
		return turn{}, err
	}
	if duplicate {
		return turn{}, ErrConflict
	}
	answerOrdinal := ordinal + 1
	userOrdinal := answerOrdinal
	var user *Message
	if request.RetryID != "" {
		if err := tx.QueryRowContext(ctx, `SELECT ordinal,body FROM ai_messages WHERE owner=$1 AND conversation=$2
			AND role='user' ORDER BY ordinal DESC LIMIT 1`, owner, id).Scan(&userOrdinal, &request.Text); err != nil {
			return turn{}, err
		}
	} else {
		user = &Message{ID: uuid.NewString(), Role: "user", State: "complete", Text: request.Text, CreatedAt: time.Now().UnixMilli()}
		if _, err := tx.ExecContext(ctx, `INSERT INTO ai_messages(owner,conversation,id,ordinal,role,state,body)
			VALUES($1,$2,$3,$4,'user','complete',$5)`, owner, id, user.ID, userOrdinal, user.Text); err != nil {
			return turn{}, err
		}
		answerOrdinal++
	}
	history, err := readHistory(ctx, tx, owner, id, userOrdinal)
	if err != nil {
		return turn{}, err
	}
	answer := Message{ID: request.RequestID, Role: "assistant", State: "streaming", Model: request.Model, CreatedAt: time.Now().UnixMilli()}
	if _, err := tx.ExecContext(ctx, `INSERT INTO ai_messages(owner,conversation,id,ordinal,role,state,body,model,lease_until)
		VALUES($1,$2,$3,$4,'assistant','streaming','',$5,now()+$6*interval '1 second')`, owner, id,
		answer.ID, answerOrdinal, answer.Model, int(lease.Seconds())); err != nil {
		return turn{}, err
	}
	if ordinal == 0 {
		c.Title = titleFor(request.Text)
	}
	prefs, err := json.Marshal(request.Selection)
	if err != nil {
		return turn{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE ai_conversations SET title=$3,selection=$4,updated_at=now() WHERE owner=$1 AND id=$2`,
		owner, id, c.Title, string(prefs)); err != nil {
		return turn{}, err
	}
	if err := tx.Commit(); err != nil {
		return turn{}, err
	}
	return turn{request: request, plan: plan, user: user, answer: answer, history: history}, nil
}

func readHistory(ctx context.Context, tx *sql.Tx, owner, id string, before int) ([]localai.Message, error) {
	rows, err := tx.QueryContext(ctx, `WITH turns AS (
		SELECT ordinal,role,body,state,count(*) FILTER (WHERE role='user') OVER (ORDER BY ordinal) AS turn
		FROM ai_messages WHERE owner=$1 AND conversation=$2 AND ordinal<$3
	), latest AS (
		SELECT DISTINCT ON (turn,role) turn,ordinal,role,body FROM turns
		WHERE body<>'' AND state='complete' ORDER BY turn,role,ordinal DESC
	), pairs AS (
		SELECT turn FROM latest GROUP BY turn HAVING count(*)=2 ORDER BY turn DESC LIMIT $4
	) SELECT role,body FROM latest JOIN pairs USING(turn) ORDER BY ordinal`, owner, id, before, maxHistory/2)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var history []localai.Message
	for rows.Next() {
		var value localai.Message
		if err := rows.Scan(&value.Role, &value.Content); err != nil {
			return nil, err
		}
		history = append(history, value)
	}
	return history, rows.Err()
}

func (s *Service) runTurn(ctx context.Context, owner, id string, current turn, emit Emit) error {
	answer := current.answer
	var complete localai.ChatResult
	var text strings.Builder
	var inference time.Time
	lastCheckpoint := time.Now()
	err := emit("start", map[string]any{"user": current.user, "assistant": answer})
	if err == nil {
		var preview Preview
		preview, err = s.buildPrompt(ctx, owner, current.request.Text, current.request.Selection, current.plan, current.history, nil)
		if err == nil {
			answer.Context = attribution(preview.Context)
			err = emit("context", answer.Context)
		}
		if err == nil {
			inference = time.Now()
			complete, err = s.providers.ChatPlanned(ctx, current.plan, preview.Prompt, func(delta string) error {
				if strings.ContainsRune(delta, 0) || text.Len()+len(delta) > maxOutput {
					return localai.ErrResponse
				}
				text.WriteString(delta)
				if time.Since(lastCheckpoint) > 750*time.Millisecond {
					lastCheckpoint = time.Now()
					if err := s.checkpoint(ctx, owner, id, answer.ID, text.String()); err != nil {
						return err
					}
				}
				return emit("delta", map[string]string{"text": delta})
			})
		}
	}
	if !inference.IsZero() {
		answer.LatencyMS = float64(time.Since(inference)) / float64(time.Millisecond)
	}
	answer.State, answer.Text = "complete", text.String()
	if err != nil {
		answer.State, answer.Failure = "failed", failureMessage(err)
		if ctx.Err() != nil || errors.Is(err, context.Canceled) {
			answer.State, answer.Failure = "stopped", ""
		}
	}
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := s.finish(cleanup, owner, id, answer); err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return emit("done", struct {
		Answer Message `json:"message"`
		Report Report  `json:"report"`
	}{answer, Report{Model: answer.Model, LatencyMS: answer.LatencyMS, Usage: complete.Usage}})
}

func (s *Service) Compare(ctx context.Context, owner string, request Request, emit Emit) error {
	return s.compare(ctx, owner, request, emit, nil)
}

func (s *Service) CompareScoped(ctx context.Context, owner string, request Request, emit Emit, grant retrieval.Scope) error {
	return s.compare(ctx, owner, request, emit, &grant)
}

func (s *Service) compare(ctx context.Context, owner string, request Request, emit Emit, grant *retrieval.Scope) error {
	if !validText(strings.TrimSpace(request.Text)) {
		return ErrInput
	}
	plan, err := s.providerPlan(ctx, owner, request.Selection)
	if err != nil {
		return err
	}
	preview, err := s.buildPrompt(ctx, owner, strings.TrimSpace(request.Text), request.Selection, plan, nil, grant)
	if err != nil {
		return err
	}
	if err := emit("preview", preview); err != nil {
		return err
	}
	start := time.Now()
	var size int
	response, err := s.providers.ChatPlanned(ctx, plan, preview.Prompt, func(delta string) error {
		size += len(delta)
		if size > maxOutput || strings.ContainsRune(delta, 0) {
			return localai.ErrResponse
		}
		return emit("delta", map[string]string{"text": delta})
	})
	if err != nil {
		return err
	}
	return emit("done", Report{Model: plan.Model, LatencyMS: float64(time.Since(start)) / float64(time.Millisecond), Usage: response.Usage})
}

func (s *Service) checkpoint(ctx context.Context, owner, id, message, body string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE ai_messages SET body=$4 WHERE owner=$1 AND conversation=$2 AND id=$3 AND state='streaming'`,
		owner, id, message, body)
	return err
}

func (s *Service) finish(ctx context.Context, owner, id string, answer Message) error {
	var data any
	if answer.Context != nil {
		body, err := json.Marshal(answer.Context)
		if err != nil {
			return err
		}
		data = string(body)
	}
	result, err := s.db.ExecContext(ctx, `UPDATE ai_messages SET state=$4,body=$5,model=$6,context=$7,latency_ms=$8,failure=$9,lease_until=NULL
		WHERE owner=$1 AND conversation=$2 AND id=$3 AND state='streaming'`, owner, id, answer.ID,
		answer.State, answer.Text, answer.Model, data, answer.LatencyMS, answer.Failure)
	if err != nil {
		return err
	}
	if changed, _ := result.RowsAffected(); changed != 1 {
		return ErrConflict
	}
	return nil
}

func failureMessage(err error) string {
	if slices.ContainsFunc([]error{ErrBudget, retrieval.ErrInput, retrieval.ErrScope, localai.ErrModel, localai.ErrBusy,
		localai.ErrUnavailable, localai.ErrResponse, context.DeadlineExceeded}, func(target error) bool { return errors.Is(err, target) }) {
		return err.Error()
	}
	return "The response could not be completed."
}
