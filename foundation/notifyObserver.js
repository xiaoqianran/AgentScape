// Observers report failures independently of the operation they observe.
export function notifyObserver(context, invoke) {
  const report = error => console.error(context, error);
  try {
    const result = invoke();
    if (result?.then) Promise.resolve(result).catch(report);
  } catch (error) { report(error); }
}
