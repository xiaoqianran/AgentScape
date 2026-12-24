import shared from "./EditorPanels.module.css";

export function EditorMobileNav({ label, leftLabel, panel, onPanelChange, onBack }) {
  const panels = [["left", leftLabel], ["canvas", "Canvas"], ["right", "Inspector"]];
  return (
    <nav className={shared.mobileNav} aria-label={label}>
      <button type="button" onClick={onBack}>← Back</button>
      {panels.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={panel === id} onClick={() => onPanelChange(id)}>{name}</button>
      ))}
    </nav>
  );
}

export function EditorFileHeader({ styles, title, onBack }) {
  return (
    <div className={styles.leftHead}>
      <button type="button" className={styles.backBtn} onClick={onBack}>← Back</button>
      <div className={styles.fileTitle}>{title}</div>
    </div>
  );
}
