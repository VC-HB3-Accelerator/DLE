'use strict';

const fs = require('fs');
const { chatWith, parseJsonLoose } = require('../llm');
const { criticPromptExtra, CRITIC_HARD_ISSUES, MAX_YAW_DEG, MAX_PITCH_DEG } = require('../photoRecipe');

const MIN_PASS_SCORE = Number(process.env.ORCH_CRITIC_MIN_SCORE || 0.7);

async function criticImageFile(filePath, target, angle, { visionProvider, refHint = null } = {}) {
  const buf = fs.readFileSync(filePath);
  const b64 = buf.toString('base64');
  const mime = filePath.endsWith('.png')
    ? 'image/png'
    : filePath.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg';

  const prompt = `Ты critic для объявления техники (покупатель смотрит фото).
brand=${target.brand} model=${target.model} angle=${angle || 'unknown'}
${refHint ? `ref_hint=${refHint}` : ''}

Верни JSON:
{"pass":true|false,"score":0..1,"reasons":["..."],"geometry_ok":true|false,"issues":["extra_wheels"|"detached_header"|"melted_parts"|"wrong_machine"|"ui_overlay"|"garbled_text"|"steep_yaw"|"steep_pitch"|"busy_background"|"tilted_horizon"|"other"]}

Класс машины — по brand/model (не всё комбайн):
- зерноуборочный комбайн: обычно 4 колеса; жатка должна быть цельно с машиной;
- тягач 4×2: 2 оси (часто 4–6 колёс с учётом сдвоенных);
- самосвал/грузовик 6×4 или 6×6: 3 оси — 6 колёс (сдвоенные на ведущих) это НОРМА, НЕ extra_wheels;
- экскаватор: гусеницы/ковш; автокран: стрела; бетонотехника: бочка/насос.

ЖЁСТКИЙ fail (pass=false, score<=0.4) если есть:
- плавающие/лишние оси относительно заявленного класса (не путать 6×4 самосвал с «лишними колёсами»);
- отрыв ключевых узлов (жатка комбайна, ковш, кузов самосвала «приклеен» отдельно);
- расплавленная геометрия, несвязанные детали;
- явно другая машина/бренд (Volvo/Scania вместо КАМАЗ и т.п.);
- UI соцсетей / водяной знак / каша вместо текста логотипа;
- для front/rear: слишком крутая диагональ (явный ¾ ~45°+) или сильный вид сверху (drone) — нужен yaw/pitch примерно ≤${MAX_YAW_DEG}°/≤${MAX_PITCH_DEG}°;
- для side: должен быть почти профиль (~90°), не ¾.

${criticPromptExtra(angle)}

angle=cabin_dashboard: оценивай ТОЛЬКО интерьер (руль/приборка/кресло). НЕ fail из‑за отсутствия кузова/модели снаружи — это штатный слот салона.

НЕ fail только из‑за отсутствия читаемого названия модели на корпусе.
Ракурс приблизительный — ок, если машина целая и camera rules соблюдены.
score < ${MIN_PASS_SCORE} => pass должен быть false.`;

  try {
    const { content, model } = await chatWith(
      visionProvider,
      [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
          ],
        },
      ],
      { vision: true, json: true, maxTokens: 900 }
    );

    const parsed = parseJsonLoose(content) || { pass: false, score: 0, reasons: ['parse_fail'] };
    let score = Number(parsed.score);
    if (!Number.isFinite(score)) score = 0;
    let pass = Boolean(parsed.pass);
    const geometryOk =
      parsed.geometry_ok !== false &&
      !(parsed.issues || []).some((i) => CRITIC_HARD_ISSUES.test(String(i)));
    if (!geometryOk) {
      pass = false;
      score = Math.min(score, 0.35);
    }
    if (score < MIN_PASS_SCORE) pass = false;

    return {
      pass,
      score,
      reasons: parsed.reasons || [],
      issues: parsed.issues || [],
      geometry_ok: geometryOk,
      modelUsed: model,
    };
  } catch (e) {
    return {
      pass: false,
      score: 0,
      reasons: [`vision_error:${e.message}`],
      issues: ['vision_error'],
      geometry_ok: false,
      modelUsed: null,
      soft: true,
    };
  }
}

module.exports = { criticImageFile, MIN_PASS_SCORE };
