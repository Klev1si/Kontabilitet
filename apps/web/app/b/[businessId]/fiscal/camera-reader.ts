import {
  BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer,
  MultiFormatOneDReader, NotFoundException, RGBLuminanceSource,
} from '@zxing/library';

export function createScanner() {
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39,
  ]]]);
  const reader = new MultiFormatOneDReader(hints);
  let previous = '';
  let blocked = '';
  return {
    rearm() { blocked = previous = ''; },
    read({ data, width, height }: ImageData) {
      const pixels = new Int32Array(data.buffer, data.byteOffset, width * height);
      const source = new RGBLuminanceSource(pixels, width, height);
      let code = '';
      try {
        code = reader.decode(new BinaryBitmap(new HybridBinarizer(source)), hints).getText().trim();
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
      }
      // Dy lexime radhazi. Humbja e fokusit nuk duhet të shtojë një copë tjetër.
      if (code && code === previous && code !== blocked) {
        blocked = code;
        return code;
      }
      previous = code;
    },
  };
}
