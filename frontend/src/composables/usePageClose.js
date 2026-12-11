/**
 * Стрелка «назад» в PageNavWidget (правый нижний угол).
 * Поведение одно для всех ролей: шаг назад по истории SPA, иначе — главная
 * (`home`: гость остаётся на `/`, вошедший перенаправляется роутером на свою карточку).
 * На самой главной стрелка скрыта.
 * Страницы могут зарегистрировать beforeClose через PageCloseButton (побочные действия перед уходом).
 */
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthContext } from '@/composables/useAuth';

/**
 * @typedef {{
 *   id: symbol,
 *   beforeClose?: ((ctx: { backPath: string|null }) => void|Promise<void>)|null,
 *   onClose?: Function|null,
 * }} PageCloseEntry
 */

/** @type {import('vue').Ref<PageCloseEntry[]>} */
const stack = ref([]);

/** Окно, в котором повторное нажатие считается случайным двойным тапом. */
const DOUBLE_TAP_GUARD_MS = 500;
let closeLocked = false;

/** Предыдущий путь внутри SPA (vue-router history.state.back) или null. */
function getBackPath() {
  try {
    const back = window.history.state?.back;
    return typeof back === 'string' && back !== '' ? back : null;
  } catch {
    return null;
  }
}

export function usePageClose() {
  const route = useRoute();
  const router = useRouter();
  const { userId } = useAuthContext();

  const active = computed(() => {
    const list = stack.value;
    return list.length ? list[list.length - 1] : null;
  });

  const isHomeScreen = computed(() => {
    if (route.name === 'home') return true;
    const me = userId?.value;
    return (
      route.name === 'contact-details'
      && me != null
      && me !== ''
      && String(route.params.id) === String(me)
    );
  });

  const showClose = computed(() => !isHomeScreen.value);

  /**
   * @param {Omit<PageCloseEntry, 'id'>} config
   * @returns {() => void} unregister
   */
  function registerPageClose(config) {
    const id = Symbol('page-close');
    stack.value = [...stack.value, { id, ...config }];
    return () => {
      stack.value = stack.value.filter((entry) => entry.id !== id);
    };
  }

  async function closePage() {
    if (closeLocked) return;
    closeLocked = true;
    setTimeout(() => {
      closeLocked = false;
    }, DOUBLE_TAP_GUARD_MS);

    const cfg = active.value;
    const backPath = getBackPath();
    if (typeof cfg?.onClose === 'function') {
      cfg.onClose();
    }
    if (typeof cfg?.beforeClose === 'function') {
      try {
        await cfg.beforeClose({ backPath });
      } catch (error) {
        console.error('[usePageClose] beforeClose failed:', error);
      }
    }
    if (backPath) {
      router.back();
      return;
    }
    router.push({ name: 'home' });
  }

  return {
    showClose,
    closePage,
    registerPageClose,
  };
}
