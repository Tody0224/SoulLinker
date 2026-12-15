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

  if (intScale >= 1) {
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
