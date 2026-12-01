import type { GenLayerNetworkConfig } from './interfaces';

export const STUDIO_NEXT_SOURCE_HASHES = {
  evaluationJudge: '4fecf1de660cfd71ee611de908f4765d4faa4b7ee0e75ad525492de8e32e7085',
  comparisonJudge: 'ae0daff0bd22f706dd9951c2f65a969682addbbffca776ade60e08cab4b6ad88',
} as const;

export type StudioNextDeploymentStatus = {
  state: 'VERIFIED' | 'WRONG_CHAIN' | 'SOURCE_MISMATCH' | 'UNAVAILABLE';
  chainId?: number;
  evaluationJudgeVerified: boolean;
  comparisonJudgeVerified: boolean;
};

export async function verifyStudioNextDeployments(
  config: GenLayerNetworkConfig,
  fetcher: typeof fetch = fetch,
  expectedHashes: { evaluationJudge: string; comparisonJudge: string } = STUDIO_NEXT_SOURCE_HASHES,
): Promise<StudioNextDeploymentStatus> {
  let requestId = 0;
  const rpc = async (method: string, params: unknown[]) => {
    const response = await fetcher.call(globalThis, config.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++requestId, method, params }),
      credentials: 'omit',
    });
    if (!response.ok) throw new Error(`STUDIO_NEXT_HTTP_${response.status}`);
    const payload = await response.json() as { result?: unknown; error?: unknown };
    if (payload.error !== undefined || payload.result === undefined || payload.result === null) throw new Error('STUDIO_NEXT_RPC_ERROR');
    return payload.result;
  };

  try {
    const rawChainId = await rpc('eth_chainId', []);
    if (typeof rawChainId !== 'string' || !/^0x[0-9a-f]+$/i.test(rawChainId)) throw new Error('STUDIO_NEXT_CHAIN_ID_INVALID');
    const chainId = Number.parseInt(rawChainId.slice(2), 16);
    if (chainId !== config.chainId) return { state: 'WRONG_CHAIN', chainId, evaluationJudgeVerified: false, comparisonJudgeVerified: false };

    const verifyContract = async (address: `0x${string}`, expectedHash: string) => {
      const [encodedCode, schema] = await Promise.all([
        rpc('gen_getContractCode', [address]),
        rpc('gen_getContractSchema', [address]),
      ]);
      if (typeof encodedCode !== 'string' || typeof schema !== 'object' || schema === null) return false;
      const binary = atob(encodedCode);
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
      return hash === expectedHash;
    };

    const [evaluationJudgeVerified, comparisonJudgeVerified] = await Promise.all([
      verifyContract(config.evaluationJudgeAddress, expectedHashes.evaluationJudge),
      verifyContract(config.comparisonJudgeAddress, expectedHashes.comparisonJudge),
    ]);
    return {
      state: evaluationJudgeVerified && comparisonJudgeVerified ? 'VERIFIED' : 'SOURCE_MISMATCH',
      chainId,
      evaluationJudgeVerified,
      comparisonJudgeVerified,
    };
  } catch {
    return { state: 'UNAVAILABLE', evaluationJudgeVerified: false, comparisonJudgeVerified: false };
  }
}
