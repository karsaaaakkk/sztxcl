(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const files = window.SITE_MEDIA;
  const catalogue = new Map((window.EXPERIMENT || []).map(item => [item.id,item]));
  const videoLabels = {duet:"Dance duet", solo:"Outdoor dance", running:"Running duo", street:"Street dance", basketball:"Basketball", dance:"Dance solo"};
  const imageIds = ["image01","image02","image03","image04","image08","image09","image30"];
  const clamp = (value,low=0,high=1) => Math.min(high,Math.max(low,value));
  const press = (button,on) => button.setAttribute("aria-pressed",String(on));
  function coords(e,element) {
    const r=element.getBoundingClientRect();
    return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)];
  }
  function splitControl(handle,frame,host,property) {
    let split=.5,drag=null;
    function set(value) {
      split=clamp(value);
      host.style.setProperty(property,(100*split)+"%");
      handle.setAttribute("aria-valuenow",Math.round(100*split));
    }
    handle.addEventListener("pointerdown",e=>{
      if(!e.isPrimary||e.button!==0)return;
      e.preventDefault();drag=e.pointerId;handle.setPointerCapture(drag);set(coords(e,frame)[0]);
    });
    handle.addEventListener("pointermove",e=>{if(drag===e.pointerId)set(coords(e,frame)[0]);});
    handle.addEventListener("lostpointercapture",()=>{drag=null;});
    handle.addEventListener("keydown",e=>{
      const step=e.shiftKey ? .1 : .01;
      const next={Home:0,End:1,ArrowLeft:split-step,ArrowRight:split+step}[e.key];
      if(next!==undefined){e.preventDefault();set(next);}
    });
    set(.5);
    return set;
  }
  window.lucide?.createIcons();
  if(!files){
    $("vc-status").textContent="Could not load the site media catalogue."; $("vc-status").hidden=false;
    $("image-feedback").textContent="Could not load the site media catalogue."; return;
  }

  // Both video elements play their encoded tracks. The right-hand source is the
  // reference clock, including when a lower-rate classical result appears on the left.
  const player=$("vc-player"), lhs=$("vc-input"), rhs=$("vc-output");
  const media=[lhs,rhs], play=$("vc-play"), time=$("vc-time");
  const state={id:null,output:"green",left:$("v-left-mode").value,duration:0,wanted:false,
    ready:false,visible:false,failed:false,request:null,animation:0};
  function stream(){return files.videos[state.id];}
  function siteStatus(message){$("vc-status").textContent=message;$("vc-status").hidden=!message;}
  function playLabel(on){play.classList.toggle("playing",on);play.title=state.failed?"Retry":on?"Pause":"Play";play.setAttribute("aria-label",play.title);}
  function pauseMedia(){media.forEach(v=>v.pause());lhs.playbackRate=1;cancelAnimationFrame(state.animation);playLabel(false);}
  function pause(){state.wanted=false;pauseMedia();}
  function clock() {
    if(!state.id)return;
    const fps=stream().fps, t=Math.min(rhs.currentTime,state.duration);
    time.value=t;
    const label=t.toFixed(2)+" / "+state.duration.toFixed(2)+" s";
    $("vc-clock").textContent=label;time.setAttribute("aria-valuetext",label);
    $("vc-prev").disabled=!state.ready||t<.5/fps;
    $("vc-next").disabled=!state.ready||t>=state.duration-1.001/fps;
  }
  function tick() {
    if(!state.wanted||rhs.paused)return;
    clock();
    if(rhs.currentTime>=state.duration-.005){pause();return;}
    if(!lhs.seeking && lhs.readyState>=3 && rhs.readyState>=3) {
      const lag=rhs.currentTime-lhs.currentTime;
      if(Math.abs(lag)>.14)lhs.currentTime=rhs.currentTime;
      else lhs.playbackRate=Math.abs(lag)>.025 ? (lag>0?1.025:.975):1;
    }
    state.animation=requestAnimationFrame(tick);
  }
  function waitMedia(v,test,signal) {
    if(signal.aborted)return Promise.reject(new Error("Changed selection"));
    if(v.error)return Promise.reject(new Error("Decode failed"));
    if(test())return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const events=["loadedmetadata","loadeddata","canplay","seeked","progress","timeupdate"];
      const done=err=>{
        events.forEach(name=>v.removeEventListener(name,check));v.removeEventListener("error",error);
        signal.removeEventListener("abort",abort);clearTimeout(timer);err?reject(err):resolve();
      };
      const check=()=>{if(test())done();};
      const error=()=>done(new Error("Decode failed")),abort=()=>done(new Error("Changed selection"));
      const timer=setTimeout(()=>done(new Error("Timed out")),30000);
      events.forEach(name=>v.addEventListener(name,check));v.addEventListener("error",error);signal.addEventListener("abort",abort,{once:true});check();
    });
  }
  function paths() {
    const row=stream(), traditional=state.left==="traditional";
    const folder="videos/"+state.id+"/1080p/";
    const siteTrack=channel=>Math.min(row.width,row.height)===1080 ? row[channel] : folder+channel+".mp4";
    const local=state.output==="green"?"traditional.mp4":"traditional-alpha.mp4";
    return [traditional?folder+local:siteTrack("rgb"),siteTrack(state.output)];
  }
  function describe() {
    const row=stream(), traditional=state.left==="traditional", green=state.output==="green",
      leftLabel=traditional?"Closed-form":"RGB", rightLabel=green?"SnapMat green screen":"SnapMat alpha";
    $("v-label-left").textContent=leftLabel;$("v-label-right").textContent=rightLabel;
    lhs.setAttribute("aria-label",leftLabel);rhs.setAttribute("aria-label",rightLabel);
    $("v-name").textContent=videoLabels[state.id];
    player.style.setProperty("--ratio",row.width/row.height);
    document.querySelectorAll("[data-output]").forEach(b=>press(b,b.dataset.output===state.output));
    $("vc-clips").querySelectorAll("button").forEach(b=>press(b,b.dataset.clip===state.id));
  }
  async function update(at=rhs.currentTime) {
    if(!state.id)return;
    state.request?.abort();
    const request=state.request=new AbortController(), signal=request.signal;
    const retry=state.failed;state.failed=false;state.ready=false;delete player.dataset.loaded;
    pauseMedia();describe();siteStatus("");
    const slow=setTimeout(()=>{if(!signal.aborted)siteStatus("Loading video…");},400);
    try {
      const sources=paths();
      media.forEach((v,i)=>{if(retry||v.getAttribute("src")!==sources[i]){v.src=sources[i];v.load();}});
      await Promise.all(media.map(v=>waitMedia(v,()=>v.readyState>=1,signal)));
      if(signal.aborted)return;
      state.duration=Math.min(...media.map(v=>v.duration));
      const fps=stream().fps;
      const target=clamp(at,0,Math.max(0,state.duration-.5/fps));
      time.max=Math.max(0,state.duration-.5/fps);time.step=1/fps;
      media.forEach(v=>{if(Math.abs(v.currentTime-target)>.001)v.currentTime=target;});
      await Promise.all(media.map(v=>waitMedia(v,()=>v.readyState>=2 && !v.seeking,signal)));
      if(signal.aborted)return;
      state.ready=true;player.dataset.loaded=[state.id,"1080p",state.left,state.output].join(":");siteStatus("");clock();
      if(state.wanted && state.visible && !document.hidden) {
        await Promise.all(media.map(v=>v.play()));
        if(signal.aborted)return;
        if(!state.wanted||!state.visible||document.hidden){pauseMedia();return;}
        playLabel(true);tick();
      }
    } catch(err) {
      if(signal.aborted)return;
      if(err.name==="NotAllowedError"){state.wanted=false;playLabel(false);siteStatus("Press Play to start both videos.");}
      else {state.failed=true;state.ready=false;pause();siteStatus("Could not load this video. Press Retry or choose another source.");}
    } finally {clearTimeout(slow);}
  }
  function selectVideo(id) {
    state.id=id;
    update(0);
  }
  Object.keys(videoLabels).forEach(id=>{
    const row=files.videos[id];if(!row)return;
    const b=document.createElement("button"),img=new Image();
    b.type="button";b.title=videoLabels[id];b.setAttribute("aria-label",b.title);b.dataset.clip=id;img.src=row.thumb;img.alt="";
    b.append(img);b.onclick=()=>selectVideo(id);$("vc-clips").append(b);
  });
  function stepBy(delta){
    const fps=stream().fps, ref=Math.floor(rhs.currentTime*fps+1e-4);
    pause();update((ref+delta)/fps);
  }
  $("vc-prev").onclick=()=>stepBy(-1);$("vc-next").onclick=()=>stepBy(1);
  time.oninput=()=>{pause();update(Number(time.value));};
  play.onclick=()=>{
    if(state.wanted && !state.failed){pause();return;}
    state.wanted=true;update(rhs.ended||rhs.currentTime>=state.duration-.5/stream().fps?0:rhs.currentTime);
  };
  $("v-left-mode").onchange=e=>{state.left=e.target.value;update();};
  document.querySelectorAll("[data-output]").forEach(b=>b.onclick=()=>{state.output=b.dataset.output;update();});
  media.forEach(v=>v.addEventListener("ended",()=>{if(state.wanted){pause();clock();}}));
  $("vc-full").hidden=!document.fullscreenEnabled;
  $("vc-full").onclick=async()=>{try{if(document.fullscreenElement===player)await document.exitFullscreen();else await player.requestFullscreen();}catch{}};
  document.addEventListener("fullscreenchange",()=>{const label=document.fullscreenElement===player?"Exit fullscreen":"Enter fullscreen";$("vc-full").setAttribute("aria-label",label);$("vc-full").title=label;});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  new IntersectionObserver(([e])=>{state.visible=e.isIntersecting;if(!e.isIntersecting)pause();}).observe(player);
  const first=Object.keys(videoLabels).find(key=>files.videos[key]);
  if(first)selectVideo(first);else siteStatus("No video sources found.");

  const iHost=$("image-viewer"),photo=$("compare-photo"),surface=$("lens-surface"),lens=$("image-lens");
  const im={id:null,left:$("i-left-mode").value,request:0,preview:null,native:null,nativeRequest:null,zoom:false,focus:[.5,.5]};
  const setImageSplit=splitControl($("image-split"),photo,iHost,"--split");
  async function loadImage(src){const image=new Image();image.src=src;await image.decode();return image;}
  const rows=imageIds.filter(id=>files.images[id]).map(id=>{
    const label="Image "+id.slice(-2)+" · "+(catalogue.get(id)?.title || "Portrait");
    return {key:id,label,title:label,badge:id.slice(-2),thumb:files.images[id].thumb};
  });
  const rail=window.SnapMatSkinRail.create(document.querySelector(".image-picker"),{loop:true,showCount:false,
    labels:["Previous image","Next image"],onPick:selectImage});
  function drawLens() {
    if(!im.zoom)return;
    const image=im.native||im.preview;if(!image)return;
    const w=photo.clientWidth,h=photo.clientHeight,d=lens.offsetWidth;
    if(!w||!h||!d)return;
    const [x,y]=[im.focus[0]*w,im.focus[1]*h];
    lens.style.left=clamp(x-d/2,0,w-d)+"px";lens.style.top=clamp(y-d/2,0,h-d)+"px";
    const dia=lens.clientWidth,n=Math.round(dia*(devicePixelRatio||1));
    if(lens.width!==n||lens.height!==n)lens.width=lens.height=n;
    const ctx=lens.getContext("2d"),z=3.5;
    ctx.setTransform(n/dia,0,0,n/dia,0,0);ctx.fillStyle="#78ff9b";ctx.fillRect(0,0,dia,dia);
    ctx.drawImage(image,dia/2-x*z,dia/2-y*z,w*z,h*z);
  }
  function toggleLens(on) {
    im.zoom=on;surface.hidden=!on;press($("lens-toggle"),on);$("image-split").tabIndex=on?-1:0;
    $("lens-toggle").title=on?"Close magnifier":"Magnify original green-screen detail";
    $("lens-toggle").setAttribute("aria-label",$("lens-toggle").title);
    if(!on||!im.id)return;
    surface.focus({preventScroll:true});drawLens();
    if(im.native||im.nativeRequest)return;
    const id=im.id, source=files.images[id];surface.setAttribute("aria-busy","true");
    const request=im.nativeRequest=loadImage(source.nativeGreen);
    request.then(image=>{
      if(im.nativeRequest!==request || im.id!==id)return;
      if(source.nativeWidth && (image.naturalWidth!==source.nativeWidth || image.naturalHeight!==source.nativeHeight))throw Error("Mismatched original");
      im.native=image;surface.dataset.original=source.nativeGreen;surface.removeAttribute("aria-busy");drawLens();
    }).catch(()=>{if(im.nativeRequest===request){im.nativeRequest=null;surface.removeAttribute("aria-busy");$("image-feedback").textContent="Original green-screen image unavailable. The lens is showing the preview.";}});
  }
  async function paintImage(){
    if(!im.id)return;
    const version=++im.request,id=im.id,source=files.images[id],left=im.left;
    delete iHost.dataset.loaded;$("image-feedback").textContent="";
    const src=left==="rgb"?source.rgb:"results/"+id+"/traditional/cutout/000000.png";
    try{
      const [a,b]=await Promise.all([loadImage(src),loadImage(source.green)]);
      if(version!==im.request)return;
      const label=left==="rgb"?"RGB":"Closed-form";
      im.preview=b;$("compare-rgb").src=a.src;$("compare-green").src=b.src;$("i-label-left").textContent=label;
      $("compare-rgb").alt=label+" · Image "+id.slice(-2);$("compare-green").alt="SnapMat green-screen result · Image "+id.slice(-2);
      photo.style.setProperty("--image-ratio",source.nativeWidth/source.nativeHeight);
      iHost.dataset.loaded=id+":"+left;photo.style.visibility="visible";drawLens();
    }catch{if(version===im.request){photo.style.visibility="hidden";$("image-feedback").textContent="Could not load this image. Choose a thumbnail to retry.";}}
  }
  function selectImage(id) {
    im.id=id;im.preview=im.native=im.nativeRequest=null;delete surface.dataset.original;
    surface.removeAttribute("aria-busy");im.focus=[...(catalogue.get(id)?.focus||[.5,.5])];toggleLens(false);
    photo.style.visibility="hidden";setImageSplit(.5);rail.render(rows,id);paintImage();
  }
  $("i-left-mode").onchange=e=>{im.left=e.target.value;paintImage();};
  $("lens-toggle").onclick=()=>toggleLens(!im.zoom);
  surface.onpointermove=e=>{if(e.isPrimary){im.focus=coords(e,photo);drawLens();}};
  surface.onpointerdown=e=>{if(e.isPrimary){surface.setPointerCapture(e.pointerId);im.focus=coords(e,photo);drawLens();}};
  surface.onkeydown=e=>{
    if(e.key==="Escape"){toggleLens(false);$("lens-toggle").focus({preventScroll:true});return;}
    const move={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(move){e.preventDefault();const step=e.shiftKey ? .05 : .01;im.focus=im.focus.map((x,i)=>clamp(x+step*move[i]));drawLens();}
  };
  new ResizeObserver(drawLens).observe(photo);
  if(rows.length)selectImage(rows[0].key);else $("image-feedback").textContent="No gallery images found.";
})();
