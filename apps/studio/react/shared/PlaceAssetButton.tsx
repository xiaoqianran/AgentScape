import { useState } from 'react';

export type AssetPlacementTarget = {
  worldName: string;
  start: (assetId: string, label: string) => boolean;
};

export function PlaceAssetButton({ target, assetId, label, disabled, className }: {
  target?: AssetPlacementTarget;
  assetId: string;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const [failedFor, setFailedFor] = useState<string>();
  const text = target ? `放置到「${target.worldName}」` : '当前世界不可放置';
  return <>
    <button type="button" className={className} disabled={disabled || !target} title={text}
      onClick={() => { if (!target?.start(assetId, label)) setFailedFor(assetId); }}>
      {text}
    </button>
    {failedFor === assetId ? <small role="alert">资源不可用，无法开始放置。</small> : null}
  </>;
}
