// @file verify.go
// @description A reader that checks the length and SHA-256 of an asset as it is consumed.
// Used by: reader.go, excalidraw.go.
package pkg

import (
	"crypto/sha256"
	"encoding/hex"
	"hash"
	"io"
)

type verifyReader struct {
	rc      io.ReadCloser
	hash    hash.Hash
	wantSHA string
	size    int64
	read    int64
}

func newVerifyReader(rc io.ReadCloser, sha string, size int64) io.ReadCloser {
	// One byte beyond the declared size is enough to notice an overlong stream.
	limited := struct {
		io.Reader
		io.Closer
	}{io.LimitReader(rc, size+1), rc}
	return &verifyReader{rc: limited, hash: sha256.New(), wantSHA: sha, size: size}
}

func (v *verifyReader) Read(p []byte) (int, error) {
	n, err := v.rc.Read(p)
	v.read += int64(n)
	v.hash.Write(p[:n])
	if v.read > v.size {
		return n, ErrAssetSize
	}
	if err == io.EOF {
		if v.read != v.size {
			return n, ErrAssetSize
		}
		if hex.EncodeToString(v.hash.Sum(nil)) != v.wantSHA {
			return n, ErrAssetHash
		}
	}
	return n, err
}

func (v *verifyReader) Close() error { return v.rc.Close() }
