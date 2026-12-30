'use strict';

/**
 * Dealer-grade photo recipe for listing trucks / special machinery.
 * Human copy: backend/data/agent-skills/listing-package-8plus1/photo-recipe.md
 */

const MAX_YAW_DEG = 15;
const MAX_PITCH_DEG = 15;

const CAMERA_RULES = [
  `CAMERA PRO RULES (dealer listing):`,
  `front/rear yaw (left-right diagonal from machine axis) MUST be ≤${MAX_YAW_DEG}° — shallow three-quarter only, NOT a 45°+ hero shot;`,
  `camera height nearly eye-level; pitch up/down ≤${MAX_PITCH_DEG}° — NO drone/top-down, NO extreme worm's-eye;`,
  `side view is true profile (~90° yaw) at eye level;`,
  `lens feel ~35–50mm full-frame equivalent; full machine in frame with ~5–8% margin; horizon level.`,
].join(' ');

const LIGHTING_RULES =
  'LIGHTING: soft daylight or light overcast / golden hour; sun from side-rear ~30–45° for body volume; no harsh noon holes; no unfilled silhouette backlight; cabin: soft fill, no flash-in-face.';

const BACKGROUND_PAD =
  'BACKGROUND (pad): empty asphalt or concrete lot + clear blue sky ONLY. NO houses, NO buildings, NO trees, NO other vehicles, NO people, NO clutter, NO logos in scene.';

const BACKGROUND_CONTEXT =
  'BACKGROUND (context): real work site / yard / field allowed, but machine must stay clearly readable; still no watermarks or UI overlays.';

const BACKGROUND_CABIN =
  'BACKGROUND (cabin windows): clear sky or neutral exterior only; no houses/ads/objects dominating the view.';

const OBJECT_PREP =
  'OBJECT PREP: clean body; dump body usually lowered unless the angle requires raised; cabin free of personal clutter; one color/trim identity; do NOT paint brand/model lettering on the body (Cyrillic text bugs). No watermark, no social UI.';

const SIZE_HINT =
  'OUTPUT: marketplace still, ~1024–2048px long edge, photorealistic commercial product photo.';

const ANGLE_HINT = {
  front_mild_diagonal: `front view with a SHALLOW diagonal only (≤${MAX_YAW_DEG}° yaw from straight-on front), eye-level (pitch ≤${MAX_PITCH_DEG}°), full machine in frame`,
  front: `straight-on front, eye-level (pitch ≤${MAX_PITCH_DEG}°), full machine`,
  rear_mild_diagonal: `rear view with a SHALLOW diagonal only (≤${MAX_YAW_DEG}° yaw from straight-on rear), eye-level (pitch ≤${MAX_PITCH_DEG}°), full machine`,
  side: 'true side profile (~90°), eye-level, full length',
  detail_panel: 'close-up body panel WITHOUT any brand lettering',
  cabin_dashboard:
    'operator cabin INTERIOR: dashboard / instrument panel + steering + seat clearly visible, natural driver/doorway viewpoint, pitch ≤15° — NO exterior body lettering',
  context_site: `machine in field/yard context; if front/rear-biased keep yaw≤${MAX_YAW_DEG}° and pitch≤${MAX_PITCH_DEG}°`,
  alt_mild_diagonal: `alternate shallow (≤${MAX_YAW_DEG}°) front or rear diagonal, eye-level`,
  hero_front_quarter: `DEPRECATED → front_mild_diagonal (≤${MAX_YAW_DEG}° yaw)`,
  rear_quarter: `DEPRECATED → rear_mild_diagonal (≤${MAX_YAW_DEG}° yaw)`,
  detail_brand: 'close-up panel WITHOUT lettering',
  cabin_or_ops: 'cabin interior dashboard',
  alt_color_or_trim: `shallow alternate diagonal ≤${MAX_YAW_DEG}°`,
};

function bgModeForAngle(angle) {
  if (/cabin/i.test(String(angle || ''))) return 'cabin';
  if (/context/i.test(String(angle || ''))) return 'context';
  return 'pad';
}

function backgroundRules(bgMode) {
  if (bgMode === 'context') return BACKGROUND_CONTEXT;
  if (bgMode === 'cabin') return BACKGROUND_CABIN;
  return BACKGROUND_PAD;
}

/**
 * Shared prompt parts for Cursor / Wan / qwen-image gen.
 */
function buildGenPromptParts(target, angle, { bgMode } = {}) {
  const mode = bgMode || bgModeForAngle(angle);
  const hint = ANGLE_HINT[angle] || String(angle || 'unknown').replace(/_/g, ' ');
  return [
    `ORIGINAL photorealistic marketplace listing photo of ${target.brand} ${target.model}.`,
    `Use reference images only for identity (shape/colors). Do not copy a copyrighted photo.`,
    CAMERA_RULES,
    `Camera / framing: ${hint}.`,
    LIGHTING_RULES,
    backgroundRules(mode),
    OBJECT_PREP,
    `GEOMETRY HARD RULES: coherent single machine; truck/dump 6x4 with dual rears is normal; NEVER floating/extra nonsense axles; no melted parts; dump body attached.`,
    SIZE_HINT,
    `Buyer-ready commercial product photography.`,
  ];
}

function buildGenPrompt(target, angle, opts) {
  return buildGenPromptParts(target, angle, opts).join(' ');
}

/**
 * Extra critic instructions (RU) injected into vision critic.
 */
function criticPromptExtra(angle) {
  const mode = bgModeForAngle(angle);
  return `
PHOTO RECIPE critic (dealer listing):
- front/rear: yaw ≤${MAX_YAW_DEG}° (shallow only). Fail steep_yaw if obvious ¾ ~45°+ hero.
- pitch ≤${MAX_PITCH_DEG}° eye-level. Fail steep_pitch for drone top-down or extreme worm's-eye.
- pad slots: background must be mostly empty lot + sky. Fail busy_background if houses/people/other vehicles/clutter dominate.
- horizon roughly level; fail tilted_horizon if strongly skewed.
- ${mode === 'cabin' ? 'cabin slot: judge INTERIOR only (wheel/dash/seat); windows may show sky.' : ''}
- ${mode === 'context' ? 'context slot: site background allowed if machine readable.' : ''}

Issues enum ALSO may include: "steep_yaw"|"steep_pitch"|"busy_background"|"tilted_horizon"
`.trim();
}

const CRITIC_HARD_ISSUES =
  /extra_wheels|detached_header|melted_parts|wrong_machine|ui_overlay|steep_yaw|steep_pitch|busy_background|tilted_horizon/i;

module.exports = {
  MAX_YAW_DEG,
  MAX_PITCH_DEG,
  CAMERA_RULES,
  LIGHTING_RULES,
  BACKGROUND_PAD,
  BACKGROUND_CONTEXT,
  BACKGROUND_CABIN,
  OBJECT_PREP,
  ANGLE_HINT,
  bgModeForAngle,
  backgroundRules,
  buildGenPromptParts,
  buildGenPrompt,
  criticPromptExtra,
  CRITIC_HARD_ISSUES,
};
