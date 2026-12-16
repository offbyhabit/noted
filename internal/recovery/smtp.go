package recovery

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/smtp"
	"strconv"
	"strings"
	"time"

	"noted/internal/users"
)

var errMail = errors.New("password recovery mail could not be sent")

type SMTPConfig struct {
	Host, Port, From, Mode, Username, Password string
}

type Sender interface {
	Send(context.Context, string, string) error
}

type smtpSender struct {
	address, from, link, username, password string
	implicit                                bool
	tls                                     *tls.Config
}

func newSMTP(config SMTPConfig, publicURL string) (*smtpSender, error) {
	host := strings.TrimSpace(config.Host)
	if host == "" || len(host) > 253 || strings.ContainsAny(host, "/@?# \\[]\x00\r\n\t") ||
		strings.Contains(host, ":") && net.ParseIP(host) == nil {
		return nil, errors.New("SMTP_HOST must be a hostname or IP address")
	}
	port := strings.TrimSpace(config.Port)
	mode := strings.ToLower(strings.TrimSpace(config.Mode))
	if mode == "" {
		mode = "starttls"
		if port == "465" {
			mode = "implicit"
		}
	}
	if mode != "implicit" && mode != "starttls" {
		return nil, errors.New("SMTP_TLS_MODE must be implicit or starttls")
	}
	if port == "" {
		port = "587"
		if mode == "implicit" {
			port = "465"
		}
	}
	if number, err := strconv.Atoi(port); err != nil || number < 1 || number > 65535 {
		return nil, errors.New("SMTP_PORT must be a valid TCP port")
	}
	from, err := users.NormalizeEmail(config.From)
	if err != nil {
		return nil, errors.New("SMTP_FROM must be a sender email address")
	}
	if (config.Username == "") != (config.Password == "") || strings.ContainsAny(config.Username, "\x00\r\n") ||
		strings.ContainsAny(config.Password, "\x00\r\n") || len(config.Username)+len(config.Password) > 4096 {
		return nil, errors.New("set both SMTP credentials or leave both blank")
	}
	return &smtpSender{address: net.JoinHostPort(host, port), from: from, link: publicURL + "/reset-password",
		username: config.Username, password: config.Password, implicit: mode == "implicit",
		tls: &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}}, nil
}

func (s *smtpSender) Send(ctx context.Context, recipient, code string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", s.address)
	if err != nil {
		return errMail
	}
	defer conn.Close()
	interrupt := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer interrupt()
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	transport := conn
	if s.implicit {
		secure := tls.Client(conn, s.tls)
		if secure.HandshakeContext(ctx) != nil {
			return errMail
		}
		transport = secure
	}
	client, err := smtp.NewClient(transport, s.tls.ServerName)
	if err != nil {
		return errMail
	}
	defer client.Close()
	if !s.implicit && client.StartTLS(s.tls) != nil {
		return errMail
	}
	if s.username != "" && client.Auth(smtp.PlainAuth("", s.username, s.password, s.tls.ServerName)) != nil {
		return errMail
	}
	if client.Mail(s.from) != nil || client.Rcpt(recipient) != nil {
		return errMail
	}
	message, err := client.Data()
	if err != nil {
		return errMail
	}
	_, err = fmt.Fprintf(message, "From: noted. <%s>\r\nTo: %s\r\nSubject: Your noted. password reset code\r\n"+
		"Date: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n"+
		"Your password reset code is %s. It expires in 10 minutes.\r\n\r\nEnter it at %s\r\n\r\n"+
		"If you did not request a password reset, you can ignore this email.\r\n", s.from, recipient, time.Now().UTC().Format(time.RFC1123Z), code, s.link)
	if err != nil || message.Close() != nil {
		return errMail
	}
	// The relay accepted the message when DATA completed. A failure while
	// closing the SMTP session does not invalidate an already delivered code.
	_ = client.Quit()
	return nil
}
