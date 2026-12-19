// @file cookie.go
// @description The password cookie of a link: set by POST /api/public/s/{token}/unlock, valid for an hour, tied to the link and to its current password.
// Used by: public.go.
//
// The value is `<expiry unix seconds>.<hex HMAC-SHA256>` over the link id, the expiry and the stored password hash, so a
// cookie dies when the password is changed or removed, and one link's cookie opens no other link. The comparison is constant-time.
package sharing

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// cookieTTL is how long a correct password keeps a link open.
const cookieTTL = time.Hour

func cookieName(share *shareRow) string { return "drift_s_" + share.TokenHash[:16] }

func (s *Service) sign(share *shareRow, expiry int64) string {
	mac := hmac.New(sha256.New, s.cookieKey)
	mac.Write([]byte(share.ID + "|" + strconv.FormatInt(expiry, 10) + "|" + share.PasswordHash))
	return hex.EncodeToString(mac.Sum(nil))
}

// setUnlockCookie remembers a correct password for an hour.
func (s *Service) setUnlockCookie(e *core.RequestEvent, share *shareRow) {
	expiry := s.Now().Add(cookieTTL).Unix()
	http.SetCookie(e.Response, &http.Cookie{
		Name:     cookieName(share),
		Value:    strconv.FormatInt(expiry, 10) + "." + s.sign(share, expiry),
		Path:     "/",
		MaxAge:   int(cookieTTL.Seconds()),
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   e.Request.TLS != nil || strings.EqualFold(e.Request.Header.Get("X-Forwarded-Proto"), "https"),
	})
}

// unlocked reports whether the request carries a valid, unexpired cookie for the link.
func (s *Service) unlocked(e *core.RequestEvent, share *shareRow) bool {
	c, err := e.Request.Cookie(cookieName(share))
	if err != nil {
		return false
	}
	exp, sig, ok := strings.Cut(c.Value, ".")
	if !ok {
		return false
	}
	expiry, err := strconv.ParseInt(exp, 10, 64)
	if err != nil || s.Now().Unix() >= expiry {
		return false
	}
	return hmac.Equal([]byte(sig), []byte(s.sign(share, expiry)))
}
