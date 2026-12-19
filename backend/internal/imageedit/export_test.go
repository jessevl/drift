// @file export_test.go
// @description Test-only exports for the endpoint tests: an original JPEG whose EXIF holds a date, a GPS fix, a camera and orientation 6.
package imageedit

import "encoding/binary"

// OriginalWithEXIF is a small JPEG carrying the sample EXIF of exifsplice_test.go.
func OriginalWithEXIF() []byte { return jpegWith(sampleEXIF(binary.BigEndian), picture()) }
