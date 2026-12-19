/*
 * @file hevc-shim.c
 * @description The C side of Drift's HEVC WebAssembly module: decodes one HEVC still (an HEIF item or tile, or the
 * first sample of a sequence) with libde265 and hands back its planes at their native bit depth.
 * Used by: backend/internal/thumbs/hevc (built by scripts/wasm/build-hevc.sh).
 *
 * The caller writes one buffer: the parameter sets from hvcC and the item's slice data, every NAL unit preceded by
 * its length in nal_len_size bytes (big-endian), the way HEIF stores them. hevc_decode fills `info`:
 *   width, height, chroma (0 mono, 1 4:2:0, 2 4:2:2, 3 4:4:4), luma bits, chroma bits,
 *   Y pointer, Y stride, Cb pointer, Cb stride, Cr pointer, Cr stride (strides in bytes; samples above 8 bits are
 *   little-endian uint16), then the colour description of the SPS's VUI: full range flag, colour primaries,
 *   transfer characteristics, matrix coefficients (H.273 code points, 2 when unspecified); 15 uint32 in all.
 * The planes stay valid until the next hevc_decode or hevc_release, so the host reads them in place with no copy.
 * No worker threads: the host runs one module instance per concurrent decode.
 */
#include <stdint.h>
#include <stdlib.h>
#include "libde265/de265.h"

static de265_decoder_context *ctx;

__attribute__((export_name("hevc_release"))) void hevc_release(void) {
  if (ctx) {
    de265_free_decoder(ctx);
    ctx = NULL;
  }
}

__attribute__((export_name("hevc_malloc"))) void *hevc_malloc(uint32_t n) { return malloc(n); }
__attribute__((export_name("hevc_free"))) void hevc_free(void *p) { free(p); }

__attribute__((export_name("hevc_decode"))) int32_t hevc_decode(const uint8_t *data, int32_t len, int32_t nal_len_size, uint32_t *info) {
  static int initialised;
  if (!initialised) {
    // Held for the module's life: a decoder's free would otherwise drop libde265's tables and the next decoder would
    // rebuild them, which costs more than decoding a 512-pixel tile.
    if (!de265_isOK(de265_init())) return -8;
    initialised = 1;
  }
  hevc_release();
  if (nal_len_size < 1 || nal_len_size > 4 || len < 0) return -1;
  ctx = de265_new_decoder();
  if (!ctx) return -2;
  int32_t p = 0;
  while (p + nal_len_size <= len) {
    uint32_t n = 0;
    for (int32_t i = 0; i < nal_len_size; i++) n = (n << 8) | data[p + i];
    p += nal_len_size;
    if (n > (uint32_t)(len - p)) return -3;
    if (n > 0 && !de265_isOK(de265_push_NAL(ctx, data + p, (int)n, 0, NULL))) return -4;
    p += (int32_t)n;
  }
  if (!de265_isOK(de265_flush_data(ctx))) return -5;
  const de265_image *img = NULL;
  int more = 1;
  while (more && !img) {
    de265_error err = de265_decode(ctx, &more);
    if (err != DE265_OK && err != DE265_ERROR_WAITING_FOR_INPUT_DATA && !de265_isOK(err)) return -6;
    img = de265_peek_next_picture(ctx);
  }
  if (!img) return -7;
  int chroma = de265_get_chroma_format(img);
  info[0] = (uint32_t)de265_get_image_width(img, 0);
  info[1] = (uint32_t)de265_get_image_height(img, 0);
  info[2] = (uint32_t)chroma;
  info[3] = (uint32_t)de265_get_bits_per_pixel(img, 0);
  info[4] = chroma == de265_chroma_mono ? info[3] : (uint32_t)de265_get_bits_per_pixel(img, 1);
  for (int c = 0; c < 3; c++) {
    int stride = 0;
    const uint8_t *plane = (c == 0 || chroma != de265_chroma_mono) ? de265_get_image_plane(img, c, &stride) : NULL;
    info[5 + 2 * c] = (uint32_t)(uintptr_t)plane;
    info[6 + 2 * c] = (uint32_t)stride;
  }
  info[11] = (uint32_t)de265_get_image_full_range_flag(img);
  info[12] = (uint32_t)de265_get_image_colour_primaries(img);
  info[13] = (uint32_t)de265_get_image_transfer_characteristics(img);
  info[14] = (uint32_t)de265_get_image_matrix_coefficients(img);
  return 0;
}
