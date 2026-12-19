// @file thumbhash.go
// @description ThumbHash encoder: a ~30 byte blurred placeholder of an image, for tiles that render before their thumbnail arrives.
//
// Adapted from go.n16f.net/thumbhash v1.1.0 (https://github.com/galdor/go-thumbhash), Copyright (c) 2023 Nicolas
// Martyanoff, ISC License (see LICENSE-thumbhash), which ports Evan Wallace's ThumbHash (MIT,
// https://github.com/evanw/thumbhash). Only the encoder is kept; it was merged into one file, the sync.Pool buffers
// and the resize step were dropped (callers pass images of at most 100x100 pixels), and bit packing was inlined.
// Used by: the thumbnail job.
package thumbs

import (
	"errors"
	"image"
	"image/draw"
	"math"
)

// maxThumbHashDim is the largest input side; the reference encoder resizes bigger images first.
const maxThumbHashDim = 100

// EncodeThumbHash returns the ThumbHash of an image no larger than 100 x 100 pixels.
func EncodeThumbHash(img image.Image) ([]byte, error) {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w < 1 || h < 1 || w > maxThumbHashDim || h > maxThumbHashDim {
		return nil, errors.New("thumbhash: image must be between 1x1 and 100x100 pixels")
	}
	rgba := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(rgba, rgba.Bounds(), img, b.Min, draw.Src)

	// Average colour, weighted by alpha.
	var avgR, avgG, avgB, avgA float64
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			i := rgba.PixOffset(x, y)
			a := float64(rgba.Pix[i+3]) / 255.0
			avgR += float64(a / 255.0 * float64(rgba.Pix[i]))
			avgG += float64(a / 255.0 * float64(rgba.Pix[i+1]))
			avgB += float64(a / 255.0 * float64(rgba.Pix[i+2]))
			avgA += a
		}
	}
	if avgA > 0 {
		avgR, avgG, avgB = avgR/avgA, avgG/avgA, avgB/avgA
	}

	nPix := w * h
	hasAlpha := avgA < float64(nPix)
	lLimit := 7.0
	if hasAlpha {
		lLimit = 5.0
	}
	wf, hf := float64(w), float64(h)
	maxWH := math.Max(wf, hf)
	lx := imax(1, iround(lLimit*wf/maxWH))
	ly := imax(1, iround(lLimit*hf/maxWH))

	// Convert to LPQA (lightness, two chroma axes, alpha).
	L, P, Q, A := make([]float64, nPix), make([]float64, nPix), make([]float64, nPix), make([]float64, nPix)
	n := 0
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			i := rgba.PixOffset(x, y)
			a := float64(rgba.Pix[i+3]) / 255.0
			r := float64(avgR*(1-a)) + float64(a/255.0*float64(rgba.Pix[i]))
			g := float64(avgG*(1-a)) + float64(a/255.0*float64(rgba.Pix[i+1]))
			bl := float64(avgB*(1-a)) + float64(a/255.0*float64(rgba.Pix[i+2]))
			L[n], P[n], Q[n], A[n] = (r+g+bl)/3.0, (r+g)/2.0-bl, r-g, a
			n++
		}
	}

	fx := make([]float64, w)
	encodeChannel := func(channel []float64, nx, ny int) (dc float64, ac []float64, scale float64) {
		for cy := 0; cy < ny; cy++ {
			for cx := 0; cx*ny < nx*(ny-cy); cx++ {
				f := 0.0
				for x := 0; x < w; x++ {
					fx[x] = math.Cos(math.Pi / wf * float64(cx) * (float64(x) + 0.5))
				}
				for y := 0; y < h; y++ {
					fy := math.Cos(math.Pi / hf * float64(cy) * (float64(y) + 0.5))
					for x := 0; x < w; x++ {
						f += float64(channel[x+y*w] * fx[x] * fy)
					}
				}
				f /= float64(nPix)
				if cx > 0 || cy > 0 {
					ac = append(ac, f)
					scale = math.Max(scale, math.Abs(f))
				} else {
					dc = f
				}
			}
		}
		if scale > 0 {
			for i := range ac {
				ac[i] = 0.5 + float64(0.5/scale*ac[i])
			}
		}
		return
	}

	lDC, lAC, lScale := encodeChannel(L, imax(lx, 3), imax(ly, 3))
	pDC, pAC, pScale := encodeChannel(P, 3, 3)
	qDC, qAC, qScale := encodeChannel(Q, 3, 3)
	var aDC, aScale float64
	var aAC []float64
	if hasAlpha {
		aDC, aAC, aScale = encodeChannel(A, 5, 5)
	}

	landscape := w > h
	lCount := lx
	if landscape {
		lCount = ly
	}

	acs := [][]float64{lAC, pAC, qAC}
	if hasAlpha {
		acs = append(acs, aAC)
	}
	nAC := len(lAC) + len(pAC) + len(qAC)
	if hasAlpha {
		nAC += len(aAC)
	}
	start := 5
	if hasAlpha {
		start = 6
	}
	hash := make([]byte, start+(nAC+1)/2)

	header24 := iround(63.0*lDC) | iround(31.5+float64(31.5*pDC))<<6 | iround(31.5+float64(31.5*qDC))<<12 | iround(31.0*lScale)<<18
	if hasAlpha {
		header24 |= 1 << 23
	}
	hash[0], hash[1], hash[2] = byte(header24), byte(header24>>8), byte(header24>>16)

	header16 := lCount | iround(63.0*pScale)<<3 | iround(63.0*qScale)<<9
	if landscape {
		header16 |= 1 << 15
	}
	hash[3], hash[4] = byte(header16), byte(header16>>8)

	if hasAlpha {
		hash[5] = byte(iround(15.0*aDC) | iround(15.0*aScale)<<4)
	}

	idx := 0
	for _, ac := range acs {
		for _, f := range ac {
			hash[start+idx/2] |= byte(iround(15.0*f) << ((idx & 1) * 4))
			idx++
		}
	}
	return hash, nil
}

func iround(x float64) int { return int(math.Round(x)) }

func imax(x, y int) int {
	if x >= y {
		return x
	}
	return y
}
