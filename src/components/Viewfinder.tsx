// Viewfinder chrome: rule-of-thirds lines and corner brackets, drawn over a panel.
// The parent must be `relative`. Purely decorative, so it is hidden from assistive tech.
export default function ViewfinderFrame({
  inset = "1.5rem",
  bracketClassName = "border-white/85",
  gridClassName = "bg-white/15",
  showGrid = true,
}: {
  inset?: string;
  bracketClassName?: string;
  gridClassName?: string;
  showGrid?: boolean;
}) {
  const bracket = `absolute h-10 w-10 ${bracketClassName}`;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {showGrid && (
        <>
          <div className={`absolute inset-y-0 left-1/3 w-px ${gridClassName}`} />
          <div className={`absolute inset-y-0 left-2/3 w-px ${gridClassName}`} />
          <div className={`absolute inset-x-0 top-1/3 h-px ${gridClassName}`} />
          <div className={`absolute inset-x-0 top-2/3 h-px ${gridClassName}`} />
        </>
      )}
      <div className={`${bracket} border-l-[3px] border-t-[3px]`} style={{ left: inset, top: inset }} />
      <div className={`${bracket} border-r-[3px] border-t-[3px]`} style={{ right: inset, top: inset }} />
      <div className={`${bracket} border-b-[3px] border-l-[3px]`} style={{ left: inset, bottom: inset }} />
      <div className={`${bracket} border-b-[3px] border-r-[3px]`} style={{ right: inset, bottom: inset }} />
    </div>
  );
}
