import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {requestJsonProposal} from './TaskModelClient.js';
import sharp from 'sharp';

export async function design(task,env=process.env){
  const configuration={baseUrl:env.AGENTSCAPE_TEST_LLM_BASE_URL,apiKey:env.AGENTSCAPE_TEST_LLM_API_KEY,
    modelId:env.AGENTSCAPE_TEST_LLM_MODEL,jsonOutput:true,taskCompilerDisableThinking:true};
  const project=await requestJsonProposal({task},{configuration,timeoutMs:60000,maxTokens:6500,
    request:(url,options)=>fetch(url,{...options,body:JSON.stringify({...JSON.parse(options.body),enable_thinking:false})}),
    systemPrompt:'You have your own disposable Linux computer. Return JSON {"files":{"index.html":"..."},"commands":[]} with source files and arrays of argv to run in order. Choose Python, Node, npm, bash, or hand-written HTML/CSS/JS. All CSS, canvas, SVG, scripts and local files welcome. Use flat filenames. Produce index.html for Chromium 960x500, no server. npm and PyPI available. Prefer concise code around 2000 characters. No secrets.'});
  if(!project.files||!Array.isArray(project.commands))throw Error('Invalid project');
  return project;
}

export async function renderProject(project,env=process.env){
  const input=JSON.stringify(project);
  if(Buffer.byteLength(input)>96000)throw Error('Project too large');
  const path=fileURLToPath(new URL('../../services/workspace-providers/modal-sandbox/studio.py',import.meta.url));
  const data=await new Promise((resolve,reject)=>{
    const child=spawn(env.MODAL_HOST_PYTHON,['-E','-s','-B',path,env.AGENTSCAPE_MODAL_APP],{windowsHide:true,timeout:360000,stdio:['pipe','pipe','ignore']});
    let text='';
    child.stdout.on('data',b=>{text+=b;if(text.length>3100000)child.kill();});
    child.on('error',reject);child.stdin.on('error',reject);
    child.on('close',code=>code===0?resolve(Buffer.from(text.trim(),'base64')):reject(Error('Cloud project failed')));
    child.stdin.end(input);
  });
  return (await sharp(data,{limitInputPixels:960*500}).resize(960,500).png().toBuffer()).toString('base64');
}
