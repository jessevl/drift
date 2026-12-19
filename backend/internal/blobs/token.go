// @file token.go
// @description Short-lived HMAC tokens that let <img>, <video> and download links read a blob without an Authorization header.
// Used by: routes.go.
//
// A token binds a user, a blob hash and an expiry. It is signed with a key derived from the users collection's
// auth-token secret, so rotating that secret invalidates all blob tokens and no extra secret needs storing.
package blobs

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// TokenTTL is how long a blob token stays valid.
const TokenTTL = time.Hour

// Token errors, for errors.Is.
var (
	ErrTokenInvalid = errors.New("blob token is invalid")
	ErrTokenExpired = errors.New("blob token has expired")
)

type tokenClaims struct {
	Exp  int64  `json:"exp"`
	User string `json:"user"`
	SHA  string `json:"sha"`
}

// signingKey derives the HMAC key.
func signingKey(app core.App) ([]byte, error) {
	users, err := app.FindCachedCollectionByNameOrId("users")
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256([]byte("drift-blob-token:" + users.AuthToken.Secret))
	return sum[:], nil
}

func sign(key, payload []byte) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write(payload)
	return mac.Sum(nil)
}

// MintToken returns a token for the user to read the blob until exp.
func MintToken(app core.App, user, sha string, exp time.Time) (string, error) {
	key, err := signingKey(app)
	if err != nil {
		return "", err
	}
	payload, _ := json.Marshal(tokenClaims{Exp: exp.Unix(), User: user, SHA: sha})
	enc := base64.RawURLEncoding
	return enc.EncodeToString(payload) + "." + enc.EncodeToString(sign(key, payload)), nil
}

// VerifyToken checks signature and expiry and returns the user and hash the token was minted for.
func VerifyToken(app core.App, token string, now time.Time) (user, sha string, err error) {
	key, err := signingKey(app)
	if err != nil {
		return "", "", err
	}
	payloadPart, macPart, ok := strings.Cut(token, ".")
	if !ok {
		return "", "", ErrTokenInvalid
	}
	enc := base64.RawURLEncoding
	payload, err1 := enc.DecodeString(payloadPart)
	mac, err2 := enc.DecodeString(macPart)
	if err1 != nil || err2 != nil || !hmac.Equal(mac, sign(key, payload)) {
		return "", "", ErrTokenInvalid
	}
	var c tokenClaims
	if json.Unmarshal(payload, &c) != nil || c.User == "" || !SHAPattern.MatchString(c.SHA) {
		return "", "", ErrTokenInvalid
	}
	if now.Unix() >= c.Exp {
		return "", "", ErrTokenExpired
	}
	return c.User, c.SHA, nil
}
