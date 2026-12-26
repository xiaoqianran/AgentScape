import {requestJsonProposal} from './TaskModelClient.js';

export function lifeModelPolicy(env,onUsage) {
  const {AGENTSCAPE_TEST_LLM_BASE_URL:baseUrl,AGENTSCAPE_TEST_LLM_API_KEY:apiKey,AGENTSCAPE_TEST_LLM_MODEL:modelId}=env;
  if(!baseUrl||!apiKey||!modelId)throw Error('LIFE_MODEL_UNCONFIGURED');
  return (view,signal)=>requestJsonProposal(view,{
    configuration:{baseUrl,apiKey,modelId,taskCompilerDisableThinking:true},signal,onUsage,timeoutMs:20000,maxTokens:512,
    systemPrompt:'You are Luna, a music-loving resident. Choose your own next activity from actions. Balance energy, enjoyment and exploring different places. Your financial goal is to earn a wage, buy a desk lamp and install it at home. Prioritize work_cafe, then buy_lamp and place_lamp when offered. Visiting alone earns nothing. Return exactly {"actionId":"one listed id"} as JSON.'
  });
}
