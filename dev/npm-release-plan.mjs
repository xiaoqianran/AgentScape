// A main push is a release only when all SDK manifests advance together.
export function shouldPublish({ event, ref, before, version, readPrevious }) {
  if (event !== 'push' || ref !== 'refs/heads/main') return true;
  if (!/^[a-f0-9]{40}$/.test(before ?? '') || /^0+$/.test(before))
    throw new Error('Cannot establish previous SDK versions; use an explicit release dispatch');
  const previous = readPrevious(before);
  if (previous.length !== 3 || previous.some(item => typeof item !== 'string' || item !== previous[0]))
    throw new Error('Previous SDK versions differ; use an explicit release dispatch');
  return previous[0] !== version;
}
