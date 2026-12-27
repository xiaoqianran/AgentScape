import {renderModalProject} from '../../services/runtimes/modal/index.mjs';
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
  const data=await renderModalProject(env,project);
  return (await sharp(data,{limitInputPixels:960*500}).resize(960,500).png().toBuffer()).toString('base64');
}
