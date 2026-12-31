// 根路径直达工具页：一次 302 直接到 /super/（不再绕 /super/index.html 触发二次 308）
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const target = new URL('/super/' + url.search, url);
  return Response.redirect(target.toString(), 302);
}
