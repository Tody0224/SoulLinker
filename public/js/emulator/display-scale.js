export const GBA_NATIVE_WIDTH = 240;
export const GBA_NATIVE_HEIGHT = 160;

/**
 * Calcula as dimensões CSS exatas para exibir o framebuffer nativo de 240x160 do GBA
 * em múltiplos inteiros dos pixels físicos do monitor, mantendo a imagem padrão
 * nítida sem derreter ou deformar colunas e linhas de pixels.
 */
export function computeGbaDisplaySize(availWidth, availHeight, devicePixelRatio = 1) {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const maxW = Math.max(1, Number(availWidth) || GBA_NATIVE_WIDTH);
  const maxH = Math.max(1, Number(availHeight) || GBA_NATIVE_HEIGHT);

  const physAvailW = Math.floor(maxW * dpr);
  const physAvailH = Math.floor(maxH * dpr);
  const intScale = Math.floor(Math.min(physAvailW / GBA_NATIVE_WIDTH, physAvailH / GBA_NATIVE_HEIGHT));

  if (intScale >= 2) {
    const physicalWidth = GBA_NATIVE_WIDTH * intScale;
    const physicalHeight = GBA_NATIVE_HEIGHT * intScale;
    return {
      cssWidth: physicalWidth / dpr,
      cssHeight: physicalHeight / dpr,
      physicalWidth,
      physicalHeight,
      physicalScale: intScale,
      dpr,
      isIntegerPhysical: true
    };
  }

  // Quando o espaço disponível é menor que 2x (480x320 físicos), evitar cair para 1x (240x160)
  // minúsculo; usar múltiplos exatos de 3:2 (pixelated) preenchendo o container sem distorcer.
  if (physAvailW >= GBA_NATIVE_WIDTH && physAvailH >= GBA_NATIVE_HEIGHT) {
    const unit = Math.floor(Math.min(maxW / 3, maxH / 2));
    const cssWidth = Math.max(GBA_NATIVE_WIDTH, unit * 3);
    const cssHeight = Math.max(GBA_NATIVE_HEIGHT, unit * 2);
    const exactFit = cssWidth <= maxW && cssHeight <= maxH;
    const finalW = exactFit ? cssWidth : Math.floor(Math.min(maxW / 3, maxH / 2)) * 3;
    const finalH = exactFit ? cssHeight : Math.floor(Math.min(maxW / 3, maxH / 2)) * 2;
    return {
      cssWidth: finalW,
      cssHeight: finalH,
      physicalWidth: Math.round(finalW * dpr),
      physicalHeight: Math.round(finalH * dpr),
      physicalScale: (finalW * dpr) / GBA_NATIVE_WIDTH,
      dpr,
      isIntegerPhysical: finalW * dpr === GBA_NATIVE_WIDTH && finalH * dpr === GBA_NATIVE_HEIGHT
    };
  }

  const fitScale = Math.min(maxW / GBA_NATIVE_WIDTH, maxH / GBA_NATIVE_HEIGHT);
  const cssWidth = Math.max(1, Math.floor(GBA_NATIVE_WIDTH * fitScale));
  const cssHeight = Math.max(1, Math.floor(GBA_NATIVE_HEIGHT * fitScale));
  return {
    cssWidth,
    cssHeight,
    physicalWidth: Math.round(cssWidth * dpr),
    physicalHeight: Math.round(cssHeight * dpr),
    physicalScale: fitScale,
    dpr,
    isIntegerPhysical: false
  };
}
