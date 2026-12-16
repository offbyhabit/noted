package recovery

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"testing"
	"time"
)

func TestSMTPRequiresVerifiedTLS(t *testing.T) {
	certificate := httptest.NewTLSServer(http.NotFoundHandler())
	defer certificate.Close()
	trust := x509.NewCertPool()
	trust.AddCert(certificate.Certificate())
	for _, mode := range []string{"starttls", "implicit", "no-starttls", "untrusted"} {
		t.Run(mode, func(t *testing.T) {
			listener, err := net.Listen("tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer listener.Close()
			_, port, err := net.SplitHostPort(listener.Addr().String())
			if err != nil {
				t.Fatal(err)
			}
			modeForClient := mode
			if mode == "untrusted" {
				modeForClient = "implicit"
			}
			if mode == "no-starttls" {
				modeForClient = "starttls"
			}
			sender, err := newSMTP(SMTPConfig{Host: "127.0.0.1", Port: port, From: "sender@example.test", Mode: modeForClient}, "https://notes.example.test")
			if err != nil {
				t.Fatal(err)
			}
			if mode != "untrusted" {
				sender.tls.RootCAs = trust
			}
			mail := make(chan string, 1)
			result := make(chan error, 1)
			go func() {
				conn, err := listener.Accept()
				if err != nil {
					result <- err
					return
				}
				defer conn.Close()
				_ = conn.SetDeadline(time.Now().Add(4 * time.Second))
				result <- smtpFixture(conn, certificate.TLS, mode, mail)
			}()
			err = sender.Send(t.Context(), "recipient@example.test", "00004217")
			if mode == "untrusted" || mode == "no-starttls" {
				if !errors.Is(err, errMail) || len(mail) != 0 {
					t.Fatalf("insecure connection was allowed: %v", err)
				}
				<-result
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if err := <-result; err != nil {
				t.Fatal(err)
			}
			body := <-mail
			if !strings.Contains(body, "00004217") || !strings.Contains(body, "https://notes.example.test/reset-password") {
				t.Fatal("delivered message did not include the code and configured URL")
			}
		})
	}
}

func smtpFixture(raw net.Conn, config *tls.Config, mode string, mail chan<- string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	conn := raw
	if mode == "implicit" || mode == "untrusted" {
		secured := tls.Server(raw, config)
		if err := secured.HandshakeContext(ctx); err != nil {
			return err
		}
		conn = secured
	}
	protocol := textproto.NewConn(conn)
	if err := protocol.PrintfLine("220 localhost test relay"); err != nil {
		return err
	}
	for {
		line, err := protocol.ReadLine()
		if err != nil {
			return err
		}
		switch {
		case strings.HasPrefix(line, "EHLO "):
			if mode == "starttls" && conn == raw {
				err = protocol.PrintfLine("250-localhost\r\n250 STARTTLS")
			} else {
				err = protocol.PrintfLine("250 localhost")
			}
		case line == "STARTTLS" && mode == "starttls":
			if err := protocol.PrintfLine("220 Start TLS"); err != nil {
				return err
			}
			secured := tls.Server(raw, config)
			if err := secured.HandshakeContext(ctx); err != nil {
				return err
			}
			conn, protocol = secured, textproto.NewConn(secured)
		case strings.HasPrefix(line, "MAIL FROM:") && conn != raw:
			err = protocol.PrintfLine("250 OK")
		case strings.HasPrefix(line, "RCPT TO:") && conn != raw:
			err = protocol.PrintfLine("250 OK")
		case line == "DATA" && conn != raw:
			if err := protocol.PrintfLine("354 Enter mail"); err != nil {
				return err
			}
			body, readErr := protocol.ReadDotBytes()
			if readErr != nil {
				return readErr
			}
			mail <- string(body)
			err = protocol.PrintfLine("250 Received")
		case line == "QUIT":
			return protocol.PrintfLine("221 Done")
		default:
			return errors.New("unexpected SMTP command")
		}
		if err != nil {
			return err
		}
	}
}
