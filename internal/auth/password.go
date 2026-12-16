package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"strings"

	"golang.org/x/crypto/argon2"
)

const memory = 64 * 1024
const rounds = 3
const parallelism = 2
const prefix = "argon2id-v19-m65536-t3-p2"

var ErrPassword = errors.New("password must contain 12 to 128 bytes")

func CheckPasswordLength(password string) error {
	if len(password) < 12 || len(password) > 128 {
		return ErrPassword
	}
	return nil
}

func Hash(password string) (string, error) {
	if err := CheckPasswordLength(password); err != nil {
		return "", err
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hash := argon2.IDKey([]byte(password), salt, rounds, memory, parallelism, 32)
	return prefix + "$" + base64.RawStdEncoding.EncodeToString(salt) + "$" + base64.RawStdEncoding.EncodeToString(hash), nil
}
func Verify(password, encoded string) bool {
	if len(password) > 128 {
		return false
	}
	parts := strings.Split(encoded, "$")
	if len(parts) != 3 || parts[0] != prefix {
		return false
	}
	salt, saltErr := base64.RawStdEncoding.DecodeString(parts[1])
	hash, hashErr := base64.RawStdEncoding.DecodeString(parts[2])
	if saltErr != nil || hashErr != nil || len(salt) != 16 || len(hash) != 32 {
		return false
	}
	candidate := argon2.IDKey([]byte(password), salt, rounds, memory, parallelism, 32)
	return subtle.ConstantTimeCompare(candidate, hash) == 1
}
