<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Раздел «О компании»: карточки как в ленте (список / плитка). Каждая карточка — страница раздела
  со слайдами (settings.info_slides), порядок — «Позиция в разделе» (order_index).
-->
<template>
  <section
    class="about-page"
    :class="`about-page--${layout}`"
    :aria-label="t('blog.about.ariaLabel')"
  >
    <AboutInfoCarousel
      v-for="page in cards"
      :key="page.id"
      :carousel="{ title: page.title, slides: page.slides }"
      :page="page"
      portrait
      :rail-overlay="true"
    />
  </section>
</template>

<script setup>
  import { computed, onMounted, ref } from 'vue';
  import { useI18n } from 'vue-i18n';
  import AboutInfoCarousel from '@/components/blog/AboutInfoCarousel.vue';
  import { ABOUT_SECTION, infoSlidesOf } from '@/constants/infoSections';
  import pagesService from '@/services/pagesService';

  defineProps({
    layout: { type: String, default: 'list' },
  });

  /** Больше карточек в разделе не ждём; лента отдаёт порцию до 50 */
  const PAGE_LIMIT = 50;

  const { t } = useI18n();
  const pages = ref([]);

  const cards = computed(() =>
    pages.value
      .map((page) => ({ ...page, slides: infoSlidesOf(page) }))
      .filter((page) => page.slides.length)
      .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0) || a.id - b.id)
  );

  async function loadPages() {
    try {
      const data = await pagesService.getBlogFeedPage(
        { section: ABOUT_SECTION },
        { limit: PAGE_LIMIT }
      );
      pages.value = (data.items || []).filter((page) => page?.id);
    } catch (error) {
      console.error('[AboutCompanyCarousel] pages', error);
    }
  }

  onMounted(loadPages);
</script>

<style scoped>
  /* Список и плитка — как лента объявлений (BlogFeedCard, .blog-feed--grid в BlogView) */
  .about-page {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 28px;
    width: 100%;
    min-width: 0;
    padding-top: 20px;
  }

  .about-page--list > * {
    max-width: 560px;
  }

  .about-page--grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    align-items: stretch;
    gap: 28px 20px;
  }

  @container (max-width: 1100px) {
    .about-page--grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @container (max-width: 820px) {
    .about-page--grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 768px) {
    .about-page {
      padding-top: 12px;
    }

    .about-page--grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
