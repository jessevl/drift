// @file quota_test.go
// @description Tests DRIFT_DEFAULT_QUOTA_GB: gigabytes (fractions allowed) become bytes, anything unusable means unlimited.
package config

import "testing"

func TestDefaultQuotaIsReadInGigabytes(t *testing.T) {
	cases := map[string]int64{
		"":      0,
		"0":     0,
		"-5":    0,
		"lots":  0,
		"1":     1 << 30,
		"100":   100 << 30,
		"0.5":   1 << 29,
		" 2 ":   2 << 30,
		"1e30":  0,
		"+Inf":  0,
		"0.001": 1073741, // truncated, not rounded
	}
	for in, want := range cases {
		if got := Load(env(map[string]string{"DRIFT_DEFAULT_QUOTA_GB": in})).DefaultQuotaBytes; got != want {
			t.Errorf("DRIFT_DEFAULT_QUOTA_GB=%q gave %d, want %d", in, got, want)
		}
	}
}
