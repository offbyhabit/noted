package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDecodeWithin(t *testing.T) {
	const limit = 16
	const exact = `{"text":"12345"}`
	const message = "Test requests are limited to 16 bytes."
	for _, test := range []struct {
		name, body string
		chunked    bool
		want       int
	}{
		{"exact limit", exact, false, 200},
		{"exact limit chunked", exact, true, 200},
		{"oversized known", exact + " ", false, 413},
		{"oversized after valid object", exact + " ", true, 413},
		{"oversized within object", `{"text":"12345678"}`, true, 413},
		{"trailing object", "{} {}", true, 400},
		{"unknown field", `{"unexpected":0}`, false, 400},
	} {
		t.Run(test.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(test.body))
			req.Header.Set("Content-Type", "application/json; charset=utf-8")
			if test.chunked {
				req.ContentLength = -1
			}
			w := httptest.NewRecorder()
			var input struct {
				Text string `json:"text"`
			}
			ok := DecodeWithin(w, req, &input, limit, message)
			if ok != (test.want == 200) || w.Code != test.want {
				t.Fatalf("decode returned %t, HTTP %d, want HTTP %d", ok, w.Code, test.want)
			}
			if test.want == 413 {
				var body map[string]string
				if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || body["error"] != message {
					t.Fatalf("incorrect size limit response: %s", w.Body.String())
				}
			}
		})
	}
}
