/**
 * 全局错误边界（T080）：渲染期异常捕获 + 统一提示，避免整页白屏。
 */
export function installErrorHandler(app: import('vue').App) {
  app.config.errorHandler = (err, _instance, info) => {
    console.error('[global errorHandler]', err, info)
    // 动态插入一次性错误浮层（不阻塞用户继续操作）
    if (document.getElementById('kp-error-overlay')) return
    const el = document.createElement('div')
    el.id = 'kp-error-overlay'
    el.innerHTML = `
      <div style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center">
        <div style="background:#fff;border-radius:8px;padding:24px 28px;max-width:420px;font-size:14px;color:#303133">
          <div style="font-weight:600;margin-bottom:8px">页面出现异常</div>
          <div style="color:#909399;margin-bottom:16px">${String(err instanceof Error ? err.message : err).replace(/</g, '&lt;')}</div>
          <button onclick="location.reload()" style="background:#409eff;color:#fff;border:none;border-radius:4px;padding:6px 16px;cursor:pointer">刷新页面</button>
        </div>
      </div>`
    document.body.appendChild(el)
    setTimeout(() => document.getElementById('kp-error-overlay')?.remove(), 8000)
  }
  window.addEventListener('unhandledrejection', (e) => {
    console.error('[unhandledrejection]', e.reason)
  })
}
