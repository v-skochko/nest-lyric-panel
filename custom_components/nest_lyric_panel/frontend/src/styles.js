/** Styles of the display card. The lyrics area brings its own (lyrics-view.js). */
export const DISPLAY_CSS = `
:host{display:block;height:100%;font-family:Roboto,Arial,sans-serif}
.stage{--nlp-bg:#fff;--nlp-bg-rgb:255,255,255;--nlp-text:#101114;--nlp-secondary:#34373b;--nlp-line:#dadce0;--nlp-name:#202124;--nlp-muted:#5f6368;--nlp-track:#dfe2e6;--nlp-fill:#5f6368;--nlp-placeholder:#eef0f2;
  position:relative;box-sizing:border-box;display:grid;grid-template-columns:minmax(210px,34%) minmax(0,1fr);height:100%;min-height:0;overflow:hidden;background:var(--nlp-bg);color:var(--nlp-name)}
.stage[data-theme=dark]{--nlp-bg:#000;--nlp-bg-rgb:0,0,0;--nlp-text:#fff;--nlp-secondary:#bcbcbc;--nlp-line:#383838;--nlp-name:#fff;--nlp-muted:#bcbcbc;--nlp-track:#333;--nlp-fill:#ddd;--nlp-placeholder:#161616;color-scheme:dark}

/* Left section: cover, progress, controls, names */
.side{box-sizing:border-box;display:flex;flex-direction:column;justify-content:flex-start;align-items:center;min-width:0;min-height:0;gap:4px;padding:4px 6px 4px 4px}
.art-box{position:relative;flex:0 0 auto;width:min(100%,max(0px,calc(var(--nest-available-height,100vh) - 200px)));aspect-ratio:1;border-radius:10px;overflow:hidden;background:var(--nlp-placeholder);box-shadow:0 4px 16px #0002}
.art{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .35s ease}
.art.show{opacity:1}
.art-placeholder{position:absolute;top:0;right:0;bottom:0;left:0;display:grid;place-items:center;color:var(--nlp-muted);opacity:.45}
.art-placeholder svg{width:36%;height:36%}
.details{width:100%;min-width:0}
.progress{margin:0;color:var(--nlp-muted);font-size:14px;font-weight:500}
.progress-track{width:100%;height:5px;margin:3px 0 5px;overflow:hidden;border-radius:8px;background:var(--nlp-track)}
.progress-fill{height:100%;width:var(--progress,0%);border-radius:inherit;background:var(--nlp-fill)}
.progress-times{display:flex;justify-content:space-between;gap:8px;line-height:1.25}
.progress-times span{white-space:nowrap}
.controls{display:flex;justify-content:center;align-items:center;gap:10px;margin-top:6px}
.controls button{display:grid;place-items:center;border:0;border-radius:50%;width:44px;flex:0 1 44px;min-width:0;aspect-ratio:1;background:#e9edf1;color:#202124;cursor:pointer;padding:0}
.controls button[data-command="volume_down"],.controls button[data-command="volume_up"]{background:#d3e3fd;color:#174ea6}
.controls button[data-command="media_previous_track"],.controls button[data-command="media_next_track"]{background:#f3e9d5;color:#795525}
.controls button.play{width:52px;flex-basis:52px;background:#1db954;color:#fff}
.controls button:disabled{opacity:.35;cursor:default}
.controls button:active{transform:scale(.9);transition:transform .1s}
.controls ha-icon{--mdc-icon-size:25px}
.controls button.play ha-icon{--mdc-icon-size:29px}
.now-playing{box-sizing:border-box;width:100%;flex:1 1 0;min-height:0;display:flex;flex-direction:column;gap:2px;padding:5px 8px;overflow:hidden;transition:opacity .16s ease,transform .16s ease}
.now-playing.leave{opacity:0;transform:translateY(-8px)}
.now-playing.arrive{animation:nlpNamesIn .32s cubic-bezier(.2,.75,.25,1) both}
@keyframes nlpNamesIn{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
.name-box{display:flex;align-items:center;justify-content:center;flex:1 1 0;min-height:0;min-width:0;overflow:hidden}
.name-box[hidden]{display:none}
.name-text{display:block;width:100%;text-align:center;overflow-wrap:anywhere;white-space:normal;line-height:1.05;color:var(--nlp-name);font-weight:700}
.name-box.performer .name-text{color:var(--nlp-muted);font-weight:500}

/* Right section: the lyrics fill it completely; one line separates the sections */
.lyrics{min-width:0;min-height:0;overflow:hidden;border-left:1px solid var(--nlp-line)}
.lyrics-body{height:100%}

.stage[data-layout=compact]{grid-template-columns:minmax(130px,34%) minmax(0,1fr)}
.stage[data-layout=compact] .side{padding:5px}
.stage[data-layout=compact] .art-box{border-radius:7px}

/* Column: a lyrics-only card that sits among other dashboard cards */
.stage[data-layout=column],.stage.lyrics-only{display:block}
.stage[data-layout=column] .side,.stage.lyrics-only .side{display:none}
.stage[data-layout=column]{background:transparent;overflow:visible}
.stage[data-layout=column] .lyrics{box-sizing:border-box;height:100%;background:var(--nlp-bg);border:var(--ha-card-border-width,0) solid var(--divider-color);border-radius:var(--ha-card-border-radius,12px);box-shadow:var(--ha-card-box-shadow,none);padding:3px}
.stage[data-layout=column][data-theme=dark] .lyrics{border-color:var(--nlp-line)}
.stage.lyrics-only:not([data-layout=column]) .lyrics{height:100%;border-left:0}

.volume-indicator{position:absolute;z-index:20;right:12px;top:50%;transform:translateY(-50%);display:flex;align-items:center;gap:4px;color:#fff;background:#202124cc;border-radius:18px;padding:9px 14px;font:700 28px/1 system-ui;pointer-events:none;opacity:0;transition:opacity .2s}
.volume-indicator.visible{opacity:1}
.volume-indicator[hidden]{display:none}
.volume-sign{font-size:.6em;color:#9dc5ff}
.volume-value{display:inline-block;min-width:1.3em;text-align:right}
.volume-value.changed{animation:nlpVolume .18s ease-out}
@keyframes nlpVolume{0%{transform:translateY(var(--volume-shift,8px));opacity:.3}100%{transform:translateY(0);opacity:1}}

@media(prefers-reduced-motion:reduce){
  .art,.now-playing{transition:none}
  .now-playing.arrive,.volume-value.changed{animation:none}
  .controls button:active{transform:none}
}
`;

export const NOTE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>';

export const SKELETON = `
<div class="stage">
  <div class="side">
    <div class="art-box"><div class="art-placeholder">${NOTE_ICON}</div><img class="art" alt=""><img class="art" alt=""></div>
    <div class="details">
      <div class="progress">
        <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="progress-fill"></div></div>
        <div class="progress-times"><span class="elapsed">—:—</span><span class="duration">—:—</span></div>
      </div>
      <div class="controls">
        <button type="button" data-command="volume_down"><ha-icon icon="mdi:volume-minus"></ha-icon></button>
        <button type="button" data-command="media_previous_track"><ha-icon icon="mdi:skip-previous"></ha-icon></button>
        <button type="button" class="play" data-command="media_play_pause"><ha-icon icon="mdi:play"></ha-icon></button>
        <button type="button" data-command="media_next_track"><ha-icon icon="mdi:skip-next"></ha-icon></button>
        <button type="button" data-command="volume_up"><ha-icon icon="mdi:volume-plus"></ha-icon></button>
      </div>
    </div>
    <div class="now-playing">
      <div class="name-box song" hidden><span class="name-text"></span></div>
      <div class="name-box performer" hidden><span class="name-text"></span></div>
    </div>
  </div>
  <div class="lyrics"><div class="lyrics-body"></div></div>
  <div class="volume-indicator" hidden aria-hidden="true"><span class="volume-sign"></span><span class="volume-value"></span></div>
</div>`;
