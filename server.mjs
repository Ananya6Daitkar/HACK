import http from 'node:http'
import {createReadStream} from 'node:fs'
import fs from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {ROOT,drill,configuredSource,scenarios} from './engine.mjs'

const root=await fs.mkdtemp(join(tmpdir(),'rd-output-'))
const source=configuredSource()
let busy=0
const ids=new Map()
const types={html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',jpg:'image/jpeg',mp4:'video/mp4',svg:'image/svg+xml',json:'application/json'}
async function sendFile(req,res,path){
  const size=(await fs.stat(path)).size
  let start=0,end=size-1,code=200
  res.setHeader('Content-Type',types[path.split('.').at(-1)])
  res.setHeader('Accept-Ranges','bytes')
  if(req.headers.range){
    const m=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
    if(!m||+m[1]>=size||(m[2]&&+m[2]<+m[1])){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end()}
    start=+m[1];if(m[2])end=Math.min(+m[2],end)
    code=206;res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size)
  }
  res.writeHead(code,{'Content-Length':end-start+1})
  if(req.method==='HEAD')return res.end()
  const stream=createReadStream(path,{start,end})
  stream.on('error',()=>res.destroy()).pipe(res);res.on('close',()=>stream.destroy())
}
async function handle(req,res){
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
  const url=new URL(req.url,'http://localhost'),path=url.pathname
  if(path==='/api/drill'&&req.method==='POST'){
    const scene=url.searchParams.get('scene')
    if(!scenarios.includes(scene)||req.headers['x-reeldrill']!=='1'){res.writeHead(400);return res.end()}
    if(busy>=2){res.writeHead(429);return res.end()}
    const id=randomUUID(),out=join(root,id+'.mp4')
    busy++
    res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store','X-Accel-Buffering':'no'})
    const emit=event=>res.write(JSON.stringify(event)+'\n')
    try{
      const report=await drill({source,scene,output:out,emit})
      await fs.writeFile(join(root,id+'.json'),JSON.stringify(report,null,2))
      ids.set(id,Date.now())
      while(ids.size>16){const key=ids.keys().next().value;ids.delete(key);for(const ext of ['mp4','json'])await fs.rm(join(root,key+'.'+ext),{force:true})}
      emit({kind:'finish',id,report})
    }catch(e){
      await fs.rm(out,{force:true})
      console.error('Drill failed:',e.code||e.name)
      emit({kind:'error',text:source.label==='Box connector'?'Box drill failed. Check access to both demo folders and FFmpeg. No local substitution was made.':'Drill could not finish. Check FFmpeg, ffprobe and the archive.'})
    }finally{busy--;res.end()}
    return
  }
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);return res.end()}
  if(path==='/api/status'){
    res.setHeader('Content-Type','application/json')
    return res.end(JSON.stringify({source:source.label,planner:process.env.PLANNER_URL?'Local AI':process.env.OPENROUTER_MODEL?'OpenRouter AI':'Evidence rules'}))
  }
  if(path==='/')return sendFile(req,res,join(ROOT,'public/index.html'))
  if(/^\/(?:[012]\.jpg|app\.js|style\.css|reference\.mp4|icon\.svg)$/.test(path))return sendFile(req,res,join(ROOT,'public',path.slice(1)))
  const match=/^\/runs\/([0-9a-f-]{36})\.(mp4|json)$/.exec(path)
  if(match&&ids.has(match[1])){
    if(match[2]==='json') res.setHeader('Content-Disposition','attachment; filename="ReelDrill-evidence.json"')
    return sendFile(req,res,join(root,match[1]+'.'+match[2]))
  }
  res.writeHead(404);res.end()
}
const app=http.createServer((req,res)=>handle(req,res).catch(()=>{if(!res.headersSent)res.writeHead(404);res.end()}))
const host=process.env.HOST||'127.0.0.1'
app.listen(+(process.env.PORT||4178),host,()=>console.log('ReelDrill http://'+host+':'+app.address().port))
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>app.close(async()=>{await fs.rm(root,{recursive:true,force:true});process.exit()}))
