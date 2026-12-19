// @file embedding.go
// @description Face embeddings: SFace's 128 numbers normalized to unit length, cosine similarity, and the float16 encoding they are stored in (256 bytes a face), plus the float32 sums a person's centre is kept as.
// Used by: analyzer.go, scan.go (online assignment), cluster.go, store.go.
package faces

import (
	"encoding/binary"
	"math"
)

// Dim is the length of an SFace embedding.
const Dim = 128

// Embedding is a unit-length face embedding.
type Embedding [Dim]float32

// normalize scales v to unit length; ok is false for a zero vector.
func normalize(v []float32) (Embedding, bool) {
	var e Embedding
	var s float64
	for _, x := range v {
		s += float64(x) * float64(x)
	}
	if s == 0 || len(v) != Dim {
		return e, false
	}
	inv := float32(1 / math.Sqrt(s))
	for i, x := range v {
		e[i] = x * inv
	}
	return e, true
}

// Cosine is the cosine similarity of two unit vectors.
func Cosine(a, b *Embedding) float32 {
	var s float32
	for i := range a {
		s += a[i] * b[i]
	}
	return s
}

// Encode stores an embedding as float16, little endian.
func (e *Embedding) Encode() []byte {
	out := make([]byte, 2*Dim)
	for i, v := range e {
		binary.LittleEndian.PutUint16(out[2*i:], toHalf(v))
	}
	return out
}

// DecodeEmbedding reads a stored embedding; ok is false for anything but 256 bytes (a face drawn by hand has none).
func DecodeEmbedding(b []byte) (Embedding, bool) {
	var e Embedding
	if len(b) != 2*Dim {
		return e, false
	}
	for i := range e {
		e[i] = fromHalf(binary.LittleEndian.Uint16(b[2*i:]))
	}
	return e, true
}

// toHalf converts to IEEE 754 binary16 with round-to-nearest-even; embedding values are small, so overflow and
// subnormals only need to be correct, not fast.
func toHalf(f float32) uint16 {
	bits := math.Float32bits(f)
	sign := uint16(bits>>16) & 0x8000
	exp := int((bits>>23)&0xff) - 127 + 15
	mant := bits & 0x7fffff
	switch {
	case (bits>>23)&0xff == 0xff: // Inf or NaN
		if mant != 0 {
			return sign | 0x7e00
		}
		return sign | 0x7c00
	case exp >= 0x1f:
		return sign | 0x7c00
	case exp <= 0:
		if exp < -10 {
			return sign
		}
		mant |= 0x800000
		shift := uint32(14 - exp)
		half := uint16(mant >> shift)
		rem := mant & (1<<shift - 1)
		mid := uint32(1) << (shift - 1)
		if rem > mid || (rem == mid && half&1 == 1) {
			half++
		}
		return sign | half
	}
	half := sign | uint16(exp)<<10 | uint16(mant>>13)
	rem := mant & 0x1fff
	if rem > 0x1000 || (rem == 0x1000 && half&1 == 1) {
		half++ // a carry into the exponent is still the right rounding
	}
	return half
}

func fromHalf(h uint16) float32 {
	sign := uint32(h&0x8000) << 16
	exp := uint32(h>>10) & 0x1f
	mant := uint32(h & 0x3ff)
	switch {
	case exp == 0 && mant == 0:
		return math.Float32frombits(sign)
	case exp == 0: // subnormal
		for mant&0x400 == 0 {
			mant <<= 1
			exp--
		}
		exp++
		mant &= 0x3ff
	case exp == 0x1f:
		return math.Float32frombits(sign | 0x7f800000 | mant<<13)
	}
	return math.Float32frombits(sign | (exp+127-15)<<23 | mant<<13)
}

// Centre is a person's running sum of member embeddings (float32, 512 bytes); it changes by adding or subtracting
// one face at a time, never by recounting.
type Centre [Dim]float32

// DecodeCentre reads a stored sum; an empty value is the zero sum.
func DecodeCentre(b []byte) Centre {
	var c Centre
	if len(b) != 4*Dim {
		return c
	}
	for i := range c {
		c[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
	}
	return c
}

// Encode stores the sum.
func (c *Centre) Encode() []byte {
	out := make([]byte, 4*Dim)
	for i, v := range c {
		binary.LittleEndian.PutUint32(out[4*i:], math.Float32bits(v))
	}
	return out
}

// Add adds (sign 1) or removes (sign -1) a face.
func (c *Centre) Add(e *Embedding, sign float32) {
	for i := range c {
		c[i] += sign * e[i]
	}
}

// Unit is the direction of the sum; ok is false for an empty person.
func (c *Centre) Unit() (Embedding, bool) { return normalize(c[:]) }
