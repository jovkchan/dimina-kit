import { SIM_PANEL_PADDING, MIN_PANEL_WIDTH_PX } from '@/shared/constants'

/**
 * Calculate simulator panel width from the device's PORTRAIT outer width.
 *
 * The panel column is a fixed piece of chrome: rotating the device must
 * re-layout the phone inside it, not widen the column. Sizing it from the
 * current orientation made a landscape device (whose outer width is the
 * portrait HEIGHT) widen the column, which in turn let auto-fit zoom scale the
 * phone up — the device visibly grew on rotation instead of just turning.
 *
 * Callers therefore pass the portrait outer width regardless of the live
 * orientation.
 */
export function computeSimPanelWidth(portraitOuterWidth: number): number {
  return portraitOuterWidth + SIM_PANEL_PADDING * 2
}

/** Clamp a panel width to valid bounds. */
export function clampPanelWidth(width: number, windowWidth: number): number {
  return Math.max(MIN_PANEL_WIDTH_PX, Math.min(windowWidth - MIN_PANEL_WIDTH_PX, width))
}
