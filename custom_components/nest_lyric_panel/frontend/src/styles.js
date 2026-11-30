/** Styles of the display card. The lyrics area brings its own (lyrics-view.js). */
export const DISPLAY_CSS = `
:host{display:block;height:100%;font-family:Roboto,Arial,sans-serif}
.stage{--nlp-bg:#fff;--nlp-bg-rgb:255,255,255;--nlp-side:#f7f8fa;--nlp-text:#101114;--nlp-secondary:#34373b;--nlp-line:#dadce0;--nlp-name:#191b20;--nlp-muted:#5f6368;--nlp-track:#dfe2e6;--nlp-fill:#5f6368;--nlp-button:#e6e9ee;--nlp-blank:#e6e3dc;--nlp-blank2:#d6d2c8;--nlp-edge:0 .2em .6em #00000040;
  position:relative;box-sizing:border-box;display:grid;grid-template-columns:minmax(210px,34%) minmax(0,1fr);height:100%;min-height:0;overflow:hidden;background:var(--nlp-bg);color:var(--nlp-name)}
.stage[data-theme=dark]{--nlp-bg:#000;--nlp-bg-rgb:0,0,0;--nlp-side:#000;--nlp-text:#fff;--nlp-secondary:#bcbcbc;--nlp-line:#383838;--nlp-name:#fff;--nlp-muted:#bcbcbc;--nlp-track:#333;--nlp-fill:#ddd;--nlp-button:#232528;--nlp-blank:#232427;--nlp-blank2:#303136;--nlp-edge:0 0 0 1px #ffffff14;color-scheme:dark}

/* Left section: a stack of record sleeves, names, progress, controls.
   Every size is in em of a unit that grows with the screen: 1em is 10px on a Nest Hub. */
.side{display:flex;flex-direction:column;align-items:center;min-width:0;min-height:0;padding:.6em 0;font-size:calc(var(--u,1)*10px);background:var(--nlp-side)}
.side>*{box-sizing:border-box;width:33.8em}
.art-box{position:relative;flex:none;height:33.8em}
.sleeve{position:absolute;top:2.4em;left:2.4em;width:29em;height:29em;border-radius:.2em;box-shadow:var(--nlp-edge);background:linear-gradient(var(--dim),var(--dim)),var(--cover,linear-gradient(135deg,var(--nlp-blank2),var(--nlp-blank))) center/cover}
.sleeve.b1{--dim:#00000040;transform:translate(.7em,-.6em) rotate(2.6deg)}
.sleeve.b2{--dim:#00000066;transform:translate(-.8em,.3em) rotate(-4.2deg)}
.sleeve.b3{--dim:#0000008c;transform:translate(.4em,.5em) rotate(7deg)}
.sleeve.top{transform:rotate(-1deg);background:radial-gradient(circle closest-side,#8d9096 8%,#0d0d0d 8.6% 31%,#0006 31.6% 33%,#0000 33.6%),linear-gradient(135deg,var(--nlp-blank2),var(--nlp-blank))}
.sleeve.top::after{content:"";position:absolute;top:0;left:0;width:100%;height:100%;background:linear-gradient(90deg,#0000004d,#ffffff1a .2em,#0000 .6em),linear-gradient(270deg,#0000006b,#0000001f .3em,#0000 .7em)}
.art{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;border-radius:inherit}
.now-playing{flex:1 1 0;min-height:0;display:flex;flex-direction:column;gap:.2em;padding:.5em .8em;overflow:hidden}
.name-box{display:flex;align-items:center;flex:1 1 0;min-height:0;min-width:0;overflow:hidden}
.name-box[hidden],.album[hidden]{display:none}
.name-text{display:block;width:100%;overflow-wrap:anywhere;line-height:1.05;color:var(--nlp-name);font-weight:700}
.name-box.performer .name-text{color:var(--nlp-muted);font-weight:500}
.album{flex:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:1.5em;line-height:1.3;color:var(--nlp-muted)}
.progress{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:.8em;padding:0 .8em;font-weight:500;font-variant-numeric:tabular-nums;color:var(--nlp-muted)}
.progress span{font-size:1.4em}
.progress-track{height:.3em;overflow:hidden;border-radius:1em;background:var(--nlp-track)}
.progress-fill{height:100%;width:var(--progress,0%);background:var(--nlp-fill)}
.controls{display:flex;justify-content:center;align-items:center;gap:1.4em;margin:.6em 0 .4em}
.controls button{display:grid;place-items:center;flex:none;width:4.6em;height:4.6em;padding:0;border:0;border-radius:50%;background:none;box-shadow:inset 0 0 0 .15em var(--nlp-line);color:var(--nlp-name);font:inherit;cursor:pointer}
.transport{display:flex;align-items:center;gap:.6em;padding:.5em .8em;border-radius:99em;background:var(--nlp-button)}
.transport button{box-shadow:none}
.controls button.play{width:5.4em;height:5.4em;background:var(--nlp-name);color:var(--nlp-side)}
.controls button:disabled{opacity:.35;cursor:default}
.controls button:active{transform:scale(.9)}
.controls ha-icon{--mdc-icon-size:2.4em}
.controls button.play ha-icon{--mdc-icon-size:3em}

/* Right section: the lyrics fill it completely; one line separates the sections */
.lyrics{min-width:0;min-height:0;overflow:hidden;border-left:1px solid var(--nlp-line)}
.lyrics-body{height:100%}

.stage[data-layout=compact]{grid-template-columns:minmax(130px,34%) minmax(0,1fr)}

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
  .volume-value.changed{animation:none}
}
`;

export const SKELETON = `
<div class="stage">
  <div class="side">
    <div class="art-box">
      <div class="sleeve b3"></div><div class="sleeve b2"></div><div class="sleeve b1"></div>
      <div class="sleeve top"><img class="art" alt="" hidden></div>
    </div>
    <div class="now-playing">
      <div class="name-box song" hidden><span class="name-text"></span></div>
      <div class="name-box performer" hidden><span class="name-text"></span></div>
      <div class="album" hidden></div>
    </div>
    <div class="progress">
      <span class="elapsed">—:—</span>
      <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="progress-fill"></div></div>
      <span class="duration">—:—</span>
    </div>
    <div class="controls">
      <button type="button" data-command="volume_down"><ha-icon icon="mdi:volume-minus"></ha-icon></button>
      <span class="transport">
        <button type="button" data-command="media_previous_track"><ha-icon icon="mdi:skip-previous"></ha-icon></button>
        <button type="button" class="play" data-command="media_play_pause"><ha-icon icon="mdi:play"></ha-icon></button>
        <button type="button" data-command="media_next_track"><ha-icon icon="mdi:skip-next"></ha-icon></button>
      </span>
      <button type="button" data-command="volume_up"><ha-icon icon="mdi:volume-plus"></ha-icon></button>
    </div>
  </div>
  <div class="lyrics"><div class="lyrics-body"></div></div>
  <div class="volume-indicator" hidden aria-hidden="true"><span class="volume-sign"></span><span class="volume-value"></span></div>
</div>`;
