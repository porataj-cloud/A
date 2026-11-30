// Renders video.html frame by frame into a 1080x1920 MP4.
// Usage: node render.js <framesDir> <out.mp4>
const {chromium}=require('playwright');const {execSync}=require('child_process');const path=require('path');
const [dir,out]=process.argv.slice(2);const FPS=30;
(async()=>{
  const b=await chromium.launch();
  const pg=await b.newPage({viewport:{width:360,height:640},deviceScaleFactor:3});
  pg.on('pageerror',e=>{console.error('ERR',e.message);process.exit(1)});
  await pg.goto('file://'+path.resolve(__dirname,'video.html'));
  await pg.evaluate(()=>document.fonts.ready);await pg.waitForTimeout(300);
  const total=await pg.evaluate(()=>TOTAL);const n=Math.ceil(total*FPS);
  for(let f=0;f<n;f++){await pg.evaluate(t=>render(t),f/FPS);await pg.screenshot({path:`${dir}/f${String(f).padStart(4,'0')}.png`})}
  await b.close();
  execSync(`ffmpeg -y -loglevel error -framerate ${FPS} -i ${dir}/f%04d.png -c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p -movflags +faststart ${out}`);
  console.log('frames',n,'->',out);
})();
