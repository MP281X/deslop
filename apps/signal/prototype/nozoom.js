// No page of the game can be zoomed or scrolled: not by pinching, double tap, trackpad or keys.
{
  const s = document.createElement('style'); s.textContent = 'html,body{overscroll-behavior:none;overflow:hidden;position:fixed;inset:0;width:100%;height:100%;margin:0}*{touch-action:none!important;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}'
  document.head.append(s)
  let m = document.querySelector('meta[name=viewport]'); if (!m) { m = document.createElement('meta'); m.name = 'viewport'; document.head.append(m) }
  m.content = 'width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover'
  const no = (e) => { if (e.cancelable) e.preventDefault() }, o = { passive: false, capture: true }
  for (const n of ['gesturestart', 'gesturechange', 'gestureend', 'dblclick', 'touchmove', 'contextmenu']) document.addEventListener(n, no, o)
  // The second finger is what starts a pinch; a tap on a button still has to click.
  document.addEventListener('touchstart', (e) => { if (e.touches.length > 1 && !e.target.closest('button,a,input')) no(e) }, o)
  let last = 0; document.addEventListener('touchend', (e) => { if (e.timeStamp - last < 350 && !e.target.closest('button,a,input')) no(e); last = e.timeStamp }, o)
  addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) no(e) }, o)
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0'].includes(e.key)) no(e) }, o)
}
