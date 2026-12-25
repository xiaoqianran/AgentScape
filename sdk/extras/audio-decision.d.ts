export type AudioRole = 'input' | 'reference' | 'comparison'
export type ChoiceCriteria = readonly string[] | Readonly<Record<string, string | null>> |
  readonly {readonly name: string; readonly description: string | null}[]
export type VerifyCriteria = readonly [0, 1] | {readonly true: string; readonly false: string}

export interface AudioDecisionRequest {
  readonly questionId?: string
  readonly question: string
  /** One or two mono 16 kHz PCM16 WAV clips, up to 60 seconds combined. */
  readonly audio: readonly Uint8Array[]
  readonly audioRoles?: readonly AudioRole[]
}
export type ChoiceRequest = AudioDecisionRequest & {readonly criteria: ChoiceCriteria}
export type VerifyRequest = AudioDecisionRequest & {readonly criteria?: VerifyCriteria}
export type ScoreRequest = AudioDecisionRequest & {readonly criteria: readonly string[]; readonly scoreValues?: readonly number[]}

export interface ChoiceAnswer {type: 'choice'; choice: string; probabilities: Record<string, number>}
export interface VerifyAnswer {type: 'noul'; noul: number}
export interface ScoreAnswer {
  type: 'score'
  score: number
  probabilities: Record<string, number>
  legend: Record<string, string>
  mapped_score?: number
  score_mapping?: {values: Record<string, number>; formula: string}
}
export interface AudioDecisionResult<T = ChoiceAnswer | VerifyAnswer | ScoreAnswer> {model: string; answers: Record<string, T>}
export interface AudioDecisionItem {
  request: {
    task: 'choice' | 'noul' | 'score'; question_id: string; question: string
    criteria?: ChoiceCriteria | VerifyCriteria; audio_roles?: readonly AudioRole[]; score_values?: readonly number[]
  }
  audio: string[]
}
export interface AudioDecisionProvider {
  decide(items: AudioDecisionItem[], options: {signal: AbortSignal}): Promise<{results: AudioDecisionResult[]}>
}
export interface AudioDecisionClient {
  classify(request: ChoiceRequest, options?: {signal?: AbortSignal}): Promise<AudioDecisionResult<ChoiceAnswer>>
  verify(request: VerifyRequest, options?: {signal?: AbortSignal}): Promise<AudioDecisionResult<VerifyAnswer>>
  score(request: ScoreRequest, options?: {signal?: AbortSignal}): Promise<AudioDecisionResult<ScoreAnswer>>
  close(): void
}
export function createAudioDecisionClient(options: {
  provider: AudioDecisionProvider; maxPending?: number; batchWindowMs?: number; timeoutMs?: number
}): AudioDecisionClient
