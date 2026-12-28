export default function PlayButton({ playing, onClick }: { playing: boolean; onClick: () => void }) {
  return (
    <button type="button" className="play" aria-label={playing ? 'Pause animation' : 'Play animation'} onClick={onClick}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        {playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M5 2.5v11l8-5.5z" />}
      </svg>
    </button>
  );
}
