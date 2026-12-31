// 根路径跳转到工具页（app.flshop.cn 直接作为加载地址）
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const target = new URL('/super/index.html' + url.search, url);
  return Response.redirect(target.toString(), 302);
}
