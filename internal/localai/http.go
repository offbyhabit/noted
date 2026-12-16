package localai

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
)

var errUnsupported = errors.New("provider endpoint is unavailable")

type connection struct {
	settings Settings
	origin   *url.URL
	client   *http.Client
	token    string
}

func (c connection) send(ctx context.Context, method, path string, body any) (*http.Response, error) {
	var payload []byte
	if body != nil {
		var err error
		payload, err = json.Marshal(body)
		if err != nil || len(payload) > 1<<20 {
			return nil, ErrInvalid
		}
	}
	endpoint := *c.origin
	endpoint.Path = path
	req, err := http.NewRequestWithContext(ctx, method, endpoint.String(), bytes.NewReader(payload))
	if err != nil {
		return nil, ErrInvalid
	}
	req.Header.Set("Accept", "application/json, application/x-ndjson, text/event-stream")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	response, err := c.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if errors.Is(err, ErrDestination) {
			return nil, ErrDestination
		}
		return nil, ErrUnavailable
	}
	if response.StatusCode != http.StatusOK {
		response.Body.Close()
		switch response.StatusCode {
		case http.StatusUnauthorized, http.StatusForbidden:
			return nil, ErrCredentials
		case http.StatusNotFound, http.StatusMethodNotAllowed:
			return nil, errUnsupported
		case http.StatusTooManyRequests:
			return nil, ErrBusy
		default:
			return nil, ErrUnavailable
		}
	}
	if response.ContentLength > maxResponse {
		response.Body.Close()
		return nil, ErrResponse
	}
	return response, nil
}

func (c connection) json(ctx context.Context, method, path string, body, output any) error {
	response, err := c.send(ctx, method, path, body)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, maxResponse+1))
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil || len(data) > maxResponse || json.Unmarshal(data, output) != nil {
		return ErrResponse
	}
	return nil
}

type stream struct {
	reader *io.LimitedReader
	lines  *bufio.Scanner
}

func newStream(body io.Reader) stream {
	reader := &io.LimitedReader{R: body, N: maxResponse + 1}
	lines := bufio.NewScanner(reader)
	lines.Buffer(make([]byte, 4096), 256<<10)
	return stream{reader: reader, lines: lines}
}

func (s stream) check(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if s.reader.N <= 0 || s.lines.Err() != nil {
		return ErrResponse
	}
	return nil
}

func appendText(out *strings.Builder, text string, emit func(string) error) error {
	if text == "" {
		return nil
	}
	if out.Len()+len(text) > 1<<20 {
		return ErrResponse
	}
	out.WriteString(text)
	if emit != nil {
		return emit(text)
	}
	return nil
}

func decodeModelID(id string) bool {
	return id != "" && validText(id, 200)
}
