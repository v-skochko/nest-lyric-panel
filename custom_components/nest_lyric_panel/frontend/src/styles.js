/** Styles of the display card. The lyrics area brings its own (lyrics-view.js). */
export const DISPLAY_CSS = `
:host{display:block;height:100%;font-family:Roboto,Arial,sans-serif}
.stage{--nlp-bg:#fff;--nlp-bg-rgb:255,255,255;--nlp-side:#f7f8fa;--nlp-text:#101114;--nlp-secondary:#34373b;--nlp-line:#dadce0;--nlp-name:#191b20;--nlp-muted:#5f6368;--nlp-track:#dfe2e6;--nlp-fill:#5f6368;--nlp-button:#e6e9ee;--nlp-blank:#e6e3dc;--nlp-blank2:#d6d2c8;
  position:relative;box-sizing:border-box;display:grid;grid-template-columns:var(--side,34%) minmax(0,1fr);height:100%;min-height:0;overflow:hidden;background:var(--nlp-bg);color:var(--nlp-name)}
.stage[data-theme=dark]{--nlp-bg:#000;--nlp-bg-rgb:0,0,0;--nlp-side:#0d0e10;--nlp-text:#fff;--nlp-secondary:#bcbcbc;--nlp-line:#383838;--nlp-name:#fff;--nlp-muted:#bcbcbc;--nlp-track:#333;--nlp-fill:#ddd;--nlp-button:#232528;--nlp-blank:#232427;--nlp-blank2:#303136;color-scheme:dark}

/* Left section: the cover, names, progress, controls.
   Every size is in em of a unit that grows with the screen: 1em is 10px on a Nest Hub. */
.side{display:flex;flex-direction:column;align-items:center;min-width:0;min-height:0;padding:.6em 0;font-size:calc(var(--u,1)*10px);background:var(--nlp-side)}
.side>*{box-sizing:border-box;width:33.8em}
.art-box{position:relative;flex:none;height:33.8em}
/* Sleeves are drawn on a canvas (cover.js); it is larger than the box so that shadows fit. */
.cover{position:absolute;top:-3em;left:-3em;width:39.8em;height:39.8em;pointer-events:none}
.now-playing{flex:1 1 0;min-height:0;display:flex;flex-direction:column;gap:.3em;padding:.4em .8em .2em;overflow:hidden}
/* Fixed shares: the title sits on the bottom of its part and the performer on the top
   of its own, so the two stay close whatever sizes they are fitted to. */
.name-box{display:flex;flex:11 1 0;align-items:flex-end;min-height:0;min-width:0}
.name-box.performer{flex-grow:9;align-items:flex-start}
.name-text{display:block;width:100%;overflow-wrap:anywhere;line-height:1;color:var(--nlp-name);font-weight:700}
.name-box.performer .name-text{color:var(--nlp-muted);font-weight:500}
.album{flex:none;height:1.3em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:1.5em;line-height:1.3;color:var(--nlp-muted)}
.stage.radio .progress{visibility:hidden}
.stage.on-air .name-box.song{flex-grow:1;align-items:center}
.stage.on-air .name-box.performer,.stage.on-air .album{display:none}
.stage[data-cover=plain] .cover,.stage:not([data-cover=plain]) .art{display:none}
.progress{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:.8em;height:1.8em;padding:0 .8em;font-weight:500;font-variant-numeric:tabular-nums;color:var(--nlp-muted)}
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
.stage.no-controls .controls{display:none}
.controls ha-icon{--mdc-icon-size:2.4em}
.controls button.play ha-icon{--mdc-icon-size:3em}

/* Right section: the lyrics fill it completely; one line separates the sections */
.lyrics{min-width:0;min-height:0;overflow:hidden;border-left:1px solid var(--nlp-line)}
.lyrics-body{height:100%}

/* Plain cover: the picture alone. It is exactly as wide as the section, so it touches the top,
   the left edge and the dividing line; the section's width is chosen so that the rest fits below. */
.stage[data-cover=plain] .side{padding-top:0}
.stage[data-cover=plain] .art-box{width:100%;height:auto;aspect-ratio:1;margin-bottom:.8em;background:radial-gradient(circle closest-side,#8d9096 8%,#0d0d0d 8.6% 31%,#0006 31.6% 33%,#0000 33.6%),linear-gradient(135deg,var(--nlp-blank2),var(--nlp-blank))}
.art{display:block;width:100%;height:100%;object-fit:cover}
.art[hidden]{display:none}
/* A station: its logo whole on a plain ground (a logo is often transparent), or the egg with waves without one. */
.stage.radio[data-cover=plain] .art-box{background:var(--nlp-side)}
.stage.radio[data-cover=plain] .art-box[data-ground=dark]{background:#1b1c20}
.stage.radio[data-cover=plain] .art-box[data-ground=light]{background:#f1f2f4}
.stage.radio .art{object-fit:contain}
.stage.radio .art-box:is([data-ground=dark],[data-ground=light],[data-ground=plain]) .art{box-sizing:border-box;padding:14%}
.station{display:none;position:absolute;inset:0;place-items:center;color:var(--nlp-muted)}
.station svg{width:58%;height:auto;overflow:visible}
.stage.radio[data-cover=plain] .art[hidden]~.station{display:grid}

/* Column: a lyrics-only card that sits among other dashboard cards */
.stage[data-layout=column],.stage.lyrics-only{display:block}
.stage[data-layout=column] .side,.stage.lyrics-only .side{display:none}
.stage[data-layout=column]{background:transparent;overflow:visible}
.stage[data-layout=column] .lyrics{box-sizing:border-box;height:100%;background:var(--nlp-bg);border:var(--ha-card-border-width,0) solid var(--divider-color);border-radius:var(--ha-card-border-radius,12px);box-shadow:var(--ha-card-box-shadow,none);padding:3px}
.stage[data-layout=column][data-theme=dark] .lyrics{border-color:var(--nlp-line)}
.stage.lyrics-only:not([data-layout=column]) .lyrics{height:100%;border-left:0}

.volume-indicator{overflow:hidden;position:absolute;z-index:20;right:12px;top:50%;transform:translateY(-50%);display:flex;align-items:center;gap:4px;color:#fff;background:#202124cc;border-radius:18px;padding:9px 14px;font:700 28px/1 system-ui;pointer-events:none;opacity:0;transition:opacity .2s}
.volume-indicator.visible{opacity:1}
.volume-indicator[hidden]{display:none}
.volume-sign{font-size:.6em;color:#9dc5ff}
.volume-value{display:inline-block;min-width:1.3em;text-align:right}
/* A louder number rolls in from below, a quieter one from above. */
.volume-value.changed{animation:nlpVolume .2s ease-out}
@keyframes nlpVolume{from{transform:translateY(var(--volume-shift,1em))}to{transform:none}}

@media(prefers-reduced-motion:reduce){
  .volume-value.changed{animation:none}
}
`;

export const SKELETON = `
<div class="stage">
  <div class="side">
    <div class="art-box" role="img"></div>
    <div class="now-playing">
      <div class="name-box song"><span class="name-text"></span></div>
      <div class="name-box performer"><span class="name-text"></span></div>
      <div class="album"></div>
    </div>
    <div class="progress">
      <span class="elapsed"></span>
      <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="progress-fill"></div></div>
      <span class="duration"></span>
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
