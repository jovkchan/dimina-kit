function readMetrics() {
  const api = typeof wx === 'undefined' ? {} : wx
  const info = typeof api.getWindowInfo === 'function'
    ? api.getWindowInfo()
    : (typeof api.getSystemInfoSync === 'function' ? api.getSystemInfoSync() : {})

  const screenWidth = Number(info.screenWidth) || 0
  const screenHeight = Number(info.screenHeight) || 0
  const landscape = screenWidth > screenHeight

  return {
    orientation: landscape ? 'landscape' : 'portrait',
    orientationLabel: landscape ? '横屏' : '竖屏',
    screenWidth,
    screenHeight,
    windowWidth: Number(info.windowWidth) || screenWidth,
    windowHeight: Number(info.windowHeight) || screenHeight,
    layout: landscape ? '双栏' : '单栏',
  }
}

Page({
  data: {
    kicker: 'TABLET · LANDSCAPE',
    title: '平板横屏',
    metrics: readMetrics(),
    cards: [
      { label: '方向', hint: 'pageOrientation' },
      { label: '布局', hint: '宽屏双栏' },
      { label: '尺寸', hint: '随设备读取' },
      { label: '适配', hint: 'onResize 同步' },
    ],
  },

  onLoad() {
    this.syncMetrics()
  },

  onShow() {
    this.syncMetrics()
  },

  onResize() {
    this.syncMetrics()
  },

  syncMetrics() {
    this.setData({ metrics: readMetrics() })
  },
})
