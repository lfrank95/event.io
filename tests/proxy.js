const http=require('http'),net=require('net');
const s=http.createServer((q,r)=>{const p=http.request({host:'127.0.0.1',port:8801,path:q.url,method:q.method,headers:q.headers},x=>{r.writeHead(x.statusCode,x.headers);x.pipe(r)});p.on('error',()=>{r.writeHead(502);r.end()});q.pipe(p)});
s.on('upgrade',(q,c,h)=>{const u=net.connect(3001,'127.0.0.1',()=>{u.write(`GET ${q.url} HTTP/1.1\r\n`+Object.entries(q.headers).map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n');u.pipe(c);c.pipe(u)});u.on('error',()=>c.destroy());c.on('error',()=>u.destroy())});
s.listen(8800);
