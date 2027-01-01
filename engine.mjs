import fs from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const exec=promisify(execFile)
export const ROOT=fileURLToPath(new URL('.',import.meta.url))
const FF=process.env.FFMPEG||'ffmpeg', FP=process.env.FFPROBE||'ffprobe'
const run=(p,args)=>exec(p,args,{timeout:60000,maxBuffer:4*1024*1024})
const hash=buf=>createHash('sha256').update(buf).digest('hex')
export const filehash=async f=>hash(await fs.readFile(f))
export async function probe(file){
  let {streams,format}=JSON.parse((await run(FP,['-v','error','-show_streams','-show_format','-of','json',file])).stdout)
  const video=streams.find(s=>s.codec_type==='video')
  if(!video||!Number.isFinite(+format.duration))throw Error('No playable video')
  return {audio:streams.some(s=>s.codec_type==='audio'),seconds:+format.duration,width:video.width,height:video.height}
}
export async function inspect(path){
  let sha256=await filehash(path)
  try {
    const meta=await probe(path)
    await run(FF,['-v','error','-xerror','-nostdin','-i',path,'-map','0:v:0','-map','0:a:0?','-f','null','-'])
    return {sha256,...meta,decoded:true}
  }catch(e){if(e.code==='ENOENT')throw e;return {sha256,decoded:false}}
}
export async function manifest(title,files){
  const clips=[]
  for(const [name,path] of files){
    const meta=await inspect(path)
    if(!meta.decoded)throw Error('Cannot decode '+name)
    clips.push({name,title:name,...meta})
  }
  return {title,clips}
}
export function local(dir=join(ROOT,'archive')){
  return {label:'Local archive',async list(which){
    const root=join(dir,which)
    return (await fs.readdir(root,{withFileTypes:true})).filter(f=>f.isFile()&&/\.mp4$/i.test(f.name)).map(f=>({
      name:f.name,load:()=>fs.readFile(join(root,f.name))
    }))
  }}
}
// Discover gateways inside the Sprite. No API tokens on disk or in the browser.
export async function gateway(service){
  const {stdout}=await run('sprite-env',['connectors','find',service])
  const g=JSON.parse(stdout)
  if(g.match!=='connected'||!g.connector?.gateway_base_url)throw Error(service+' connector unavailable')
  return g.connector.gateway_base_url.replace(/\/$/,'')
}
async function bytes(response,max){
  if(!response.ok)throw Error('Connector returned HTTP '+response.status)
  let size=0,chunks=[]
  for await(const part of response.body){
    if((size+=part.length)>max)throw Error('Oversized media')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
export function box({primary,other},getGateway=gateway,request=fetch){
  if(![primary,other].every(x=>/^\d+$/.test(x))||primary===other)throw Error('Set two distinct Box folder IDs')
  return {label:'Box connector',async list(which){
    const url=await getGateway('box')
    const base=url.endsWith('/2.0')?url:url+'/2.0'
    const folder=which==='primary'?primary:other
    const query=base+'/folders/'+folder+'/items?fields=id,name,type,size&limit=100'
    const list=JSON.parse((await bytes(await request(query,{signal:AbortSignal.timeout(18000)}),200000)).toString())
    if(list.total_count>100||!Array.isArray(list.entries))throw Error('Use a dedicated small Box demo folder')
    const allowed=which==="primary"?["shore.mp4","midnight.mp4","wish.mp4"]:["take-07.mp4","wish-final.mp4"]
    const entries=list.entries.filter(e=>allowed.includes(e.name)&&e.type==='file'&&/\.mp4$/i.test(e.name))
    if(entries.length>10)throw Error('Demo folder limit exceeded')
    return entries.map(e=>{
      if(!/^\d+$/.test(e.id)||e.size>20000000)throw Error('Unexpected Box file')
      return {name:e.name,load:async()=>bytes(await request(base+'/files/'+e.id+'/content',{signal:AbortSignal.timeout(30000)}),20000000)}
    })
  }}
}
export function configuredSource(){
  if(process.env.SOURCE==='box')return box({primary:process.env.BOX_PRIMARY_ID,other:process.env.BOX_OTHER_ID})
  if(process.env.SOURCE && process.env.SOURCE!=='local')throw Error('Unknown source')
  return local()
}
export const reference=JSON.parse(await fs.readFile(join(ROOT,'archive/manifest.json'),'utf8'))
export const scenarios=['rescue','lost','healthy','corrupt']
function verdict(item,expected){
  if(!item)return 'Missing file'
  if(!item.decoded)return 'Unreadable video'
  if(expected.audio&&!item.audio)return 'Audio track missing'
  if(item.sha256!==expected.sha256)return 'Different content'
  if(Math.abs(item.seconds-expected.seconds)>.1)return 'Duration mismatch'
  return 'Verified'
}
// The optional model plans the search order. It can never execute commands or certify a match.
async function plan(gaps){
  const ids=gaps.map(x=>x.index)
  const fallback={agent:'Evidence rules',order:[...gaps].sort((a,b)=>Number(b.issue.includes('Audio'))-Number(a.issue.includes('Audio'))).map(x=>x.index)}
  if(!process.env.PLANNER_URL && !process.env.OPENROUTER_MODEL)return fallback
  try {
    const url=process.env.PLANNER_URL||((await gateway('openrouter')).replace(/\/api\/v1$/,'')+'/api/v1/chat/completions')
    const ask='Choose the order to investigate these clip IDs. Prioritize damaged sound, then unreadable clips, then missing files. Return ONLY JSON {"order":[integer IDs],"reason":"one short sentence"}. Include every ID exactly once. Facts: '+JSON.stringify(gaps.map(({index,issue})=>({index,issue})))
    const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:process.env.OPENROUTER_MODEL||'local',messages:[{role:'user',content:ask}],temperature:0,max_tokens:160}),signal:AbortSignal.timeout(16000)})
    const out=(await res.json()).choices[0].message.content.replace(/<think>[\s\S]*?<\/think>/g,'')
    const {order,reason}=JSON.parse(out.slice(out.indexOf('{'),out.lastIndexOf('}')+1))
    if(!Array.isArray(order)||order.length!==ids.length||ids.some(i=>!order.includes(i))||typeof reason!=='string')throw Error('bad plan')
    return {agent:process.env.PLANNER_URL?'Local AI':'OpenRouter AI',order,reason:reason.slice(0,175)}
  } catch {return {...fallback,agent:'Evidence rules · AI unavailable'}}
}
async function render(paths,expected,out,dir){
  let segments=[]
  for(const [i,path] of paths.entries()){
    const input=['-i',path],a=expected[i].audio
    if(!a)input.push('-f','lavfi','-i','anullsrc=r=48000:cl=stereo')
    const dest='part'+i+'.mkv'
    await run(FF,['-hide_banner','-v','error','-xerror','-nostdin',...input,'-map','0:v:0','-map',a?'0:a:0':'1:a:0','-vf','scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24','-af','aresample=48000,apad','-t',String(expected[i].seconds),'-ac','2','-c:a','pcm_s16le','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-preset','veryfast','-crf','19',join(dir,dest)])
    segments.push('file '+dest)
  }
  await fs.writeFile(join(dir,'list.txt'),segments.join('\n'))
  await run(FF,['-v','error','-xerror','-f','concat','-safe','1','-i',join(dir,'list.txt'),'-c:v','copy','-c:a','aac','-movflags','+faststart',join(dir,'cut.mp4')])
  const check=await inspect(join(dir,'cut.mp4'))
  if(!check.decoded||!check.audio||Math.abs(check.seconds-expected.reduce((s,x)=>s+x.seconds,0))>.15+paths.length*.04)throw Error('Output validation failed')
  await fs.copyFile(join(dir,'cut.mp4'),resolve(out),fs.constants.COPYFILE_EXCL)
  return check
}
export async function drill({source=configuredSource(),scene='rescue',ref=reference,output,emit=()=>{},fixture=true,planner=plan}){
  if(!scenarios.includes(scene)||!ref.clips.length||ref.clips.length>30)throw Error('Invalid drill')
  const sandbox=await fs.mkdtemp(join(tmpdir(),'reeldrill-'))
  const report={title:ref.title,started:new Date().toISOString(),scene,source:source.label,clips:[],actions:[]}
  function log(kind,info){const row={kind,...info};report.actions.push(row);emit(row)}
  try{
    log('open',{text:'Started with an empty workspace. Original archive is read-only.'})
    const primary=await source.list('primary')
    let stash
    const extras=async()=>stash??=await source.list('other')
    if(fixture&&scene==='healthy'){
      const alt=await extras()
      for(const [i,n] of [[1,'take-07.mp4'],[2,'wish-final.mp4']]){
        const src=alt.find(x=>x.name===n)
        if(src)primary.unshift({...src,name:ref.clips[i].name})
      }
    }
    let seq=0
    async function read(file,truncate=false){
      let data=await file.load()
      if(truncate)data=data.subarray(0,128)
      const path=join(sandbox,(seq++)+'.mp4')
      await fs.writeFile(path,data)
      return {path,name:file.name,meta:await inspect(path)}
    }
    const paths=[],known=new Map()
    for(const [index,clip] of ref.clips.entries()){
      const file=primary.find(x=>x.name===clip.name)
      const item=file?await read(file,fixture&&scene==='corrupt'&&index===0):null
      if(item)known.set(item.meta.sha256,item)
      const issue=verdict(item?.meta,clip)
      const record={index,title:clip.title,name:clip.name,expected:clip.sha256,observed:item?.meta||null,issue,state:issue==='Verified'?'verified':'missing'}
      if(record.state==='verified')paths[index]=item.path
      report.clips.push(record)
      log('inspect',{...record,text:clip.title+' · '+issue})
    }
    const gaps=report.clips.filter(c=>c.state==='missing')
    if(gaps.length){
      const next=await planner(gaps)
      log('plan',{...next,text:next.agent+' · '+(next.reason||'Look for exact copies in the second folder.')})
      const queue=(await extras()).filter(x=>!(fixture&&scene==='lost'&&x.name==='take-07.mp4'))
      for(const i of next.order){
        const row=report.clips[i],clip=ref.clips[i]
        log('search',{index:i,text:'Looking for '+clip.title+' by content.'})
        while(!known.has(clip.sha256)&&queue.length){
          const item=await read(queue.shift())
          known.set(item.meta.sha256,item)
        }
        const found=known.get(clip.sha256)
        if(verdict(found?.meta,clip)==='Verified'){
          paths[i]=found.path;row.state='recovered';row.candidate=found.name;row.verified=found.meta
          log('recover',{index:i,text:'Matched '+found.name+' · '+clip.sha256.slice(0,12),candidate:found.name})
        }else log('hold',{index:i,text:clip.title+' · no verified original. Keep the source.'})
      }
    }
    report.verified=report.clips.filter(c=>c.state!=='missing').length
    if(report.verified===ref.clips.length){
      log('render',{text:'Rendering the timeline and decoding it again.'})
      report.preview=await render(paths,ref.clips,output,sandbox)
    }
    report.status=report.preview?'passed':'blocked'
    report.finished=new Date().toISOString()
    return report
  }finally{await fs.rm(sandbox,{recursive:true,force:true})}
}
