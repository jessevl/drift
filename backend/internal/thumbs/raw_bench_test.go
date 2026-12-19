// @file raw_bench_test.go
// @description Benchmark of the thumbnail job body for a 30 megapixel camera raw, with and without the 1,620 px preview real cameras embed.
package thumbs

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/jpeg"
	"os"
	"testing"
	"time"
)

// texturedJPEG encodes a noisy picture, so the JPEG is about the size and cost of a photograph's (a smooth gradient
// decodes far faster).
func texturedJPEG(b *testing.B, w, h int) []byte {
	b.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	seed := uint32(2463534242)
	for i := 0; i < len(img.Pix); i += 4 {
		seed ^= seed << 13
		seed ^= seed >> 17
		seed ^= seed << 5
		x, y := (i/4)%w*6000/w, (i/4)/w*5000/h
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = uint8(x/24+int(seed&31)), uint8(y/20+int(seed>>5&31)), uint8((x+y)/40+int(seed>>10&31)), 255
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, img, &jpeg.Options{Quality: 85}); err != nil {
		b.Fatal(err)
	}
	return encoded.Bytes()
}

// BenchmarkRawPreview30MP times the whole thumbnail job body for a raw whose embedded preview is 6000 x 5000 pixels. A
// real camera file also embeds a 1,620 px preview, which bestPreview picks because the largest variant Drift makes is
// 1,600 px; the first case is the floor for a file that has only the full-size one.
func BenchmarkRawPreview30MP(b *testing.B) {
	if testing.Short() {
		b.Skip("builds a 30 megapixel JPEG")
	}
	full := texturedJPEG(b, 6000, 5000)
	small := texturedJPEG(b, 1620, 1350)
	b.Logf("the previews are %d and %d bytes", len(full), len(small))

	for _, c := range []struct {
		name     string
		previews [][]byte
	}{
		{"only the full-size preview", [][]byte{full}},
		{"with a 1620 px preview", [][]byte{full, small}},
	} {
		b.Run(c.name, func(b *testing.B) {
			// IFD0 names the first preview, its next pointer the IFD that names the second.
			size := 200
			for _, p := range c.previews {
				size += len(p)
			}
			tf := newTIFF(binary.LittleEndian, size)
			tf.order.PutUint32(tf.buf[4:], 8)
			offset := 200
			for i, p := range c.previews {
				next := uint32(0)
				if i+1 < len(c.previews) {
					next = uint32(8 + (i+1)*64)
				}
				tf.ifd(8+i*64, next, tag{0x0201, 4, 1, uint32(offset)}, tag{0x0202, 4, 1, uint32(len(p))})
				tf.put(offset, p)
				offset += len(p)
			}
			path := b.TempDir() + "/big.nef"
			if err := os.WriteFile(path, tf.buf, 0o644); err != nil {
				b.Fatal(err)
			}
			g := NewGenerator()
			defer g.Close()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				start := time.Now()
				res, err := g.Generate(context.Background(), path, "image/x-nikon-nef", b.TempDir())
				if err != nil {
					b.Fatal(err)
				}
				b.ReportMetric(float64(time.Since(start).Milliseconds()), "ms/thumb")
				_ = os.RemoveAll(res.WorkingDir)
			}
		})
	}
}
