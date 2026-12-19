// @file embedding_test.go
// @description Unit tests of the float16 embedding encoding and the person centre arithmetic.
// Used by: go test.
package faces

import (
	"math"
	"testing"
)

func TestEmbeddingEncoding(t *testing.T) {
	v := make([]float32, Dim)
	for i := range v {
		v[i] = float32(math.Sin(float64(i)))
	}
	e, ok := normalize(v)
	if !ok {
		t.Fatal("normalize")
	}
	if s := Cosine(&e, &e); math.Abs(float64(s)-1) > 1e-5 {
		t.Fatalf("self similarity %v", s)
	}
	b := e.Encode()
	if len(b) != 256 {
		t.Fatalf("%d bytes", len(b))
	}
	back, ok := DecodeEmbedding(b)
	if !ok {
		t.Fatal("decode")
	}
	if s := Cosine(&e, &back); s < 0.9999 {
		t.Fatalf("float16 round trip similarity %v", s)
	}
	for _, f := range []float32{0, 1, -2.5, 65504, 1e-6, -1e-8, 0.33333} {
		got := fromHalf(toHalf(f))
		if math.Abs(float64(got-f)) > math.Max(1e-7, math.Abs(float64(f))*1e-3) {
			t.Fatalf("half(%v) = %v", f, got)
		}
	}
	if !math.IsInf(float64(fromHalf(toHalf(1e9))), 1) {
		t.Fatal("overflow must become infinity")
	}
	if _, ok := DecodeEmbedding(nil); ok {
		t.Fatal("an empty embedding decoded")
	}
}

func TestCentreDeltas(t *testing.T) {
	a, _ := normalize(append([]float32{1}, make([]float32, Dim-1)...))
	b, _ := normalize(append([]float32{0, 1}, make([]float32, Dim-2)...))
	var c Centre
	c.Add(&a, 1)
	c.Add(&b, 1)
	c.Add(&b, 1)
	c.Add(&b, -1)
	back := DecodeCentre(c.Encode())
	u, ok := back.Unit()
	if !ok || math.Abs(float64(u[0]-u[1])) > 1e-6 || math.Abs(float64(u[0])-1/math.Sqrt2) > 1e-6 {
		t.Fatalf("centre %v %v", u[0], u[1])
	}
	var empty Centre
	if _, ok := empty.Unit(); ok {
		t.Fatal("an empty centre has no direction")
	}
}
