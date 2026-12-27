---
layout: page
sidebar: false
aside: false
title: 视频介绍
description: 从写作和中文排版到大纲排序、导出 PDF 与分享图文，用四支短片认识 Lullquill。
---

<script setup>
import { withBase } from 'vitepress'
import { nextTick, onMounted, onUnmounted, ref } from 'vue'

const films = [
  { id: 'overview', title: '从落笔到分享', length: '0:32', detail: '用一篇湖畔随笔，走一遍 Markdown 写作、排版与导出。' },
  { id: 'typography', title: '中文自动排版', length: '0:16', detail: '检查中英文间距、标点和单位，逐段选择要应用的修改。' },
  { id: 'outline', title: '大纲拖动排序', length: '0:16', detail: '拖动同级标题，让正文和子章节一起换位置。' },
  { id: 'cards', title: '图文导出与摘录', length: '0:24', detail: '切换模板、调整分页，导出四张图或单独分享一句话。' },
]
const current = ref(films[0])
const player = ref(null)
const started = ref(false)
const failed = ref(false)

function readHash() {
  current.value = films.find(film => '#' + film.id === location.hash) ?? films[0]
}

onMounted(() => {
  readHash()
  window.addEventListener('hashchange', readHash)
})
onUnmounted(() => window.removeEventListener('hashchange', readHash))

async function select(film) {
  history.replaceState(history.state, '', '#' + film.id)
  current.value = film
  started.value = true
  failed.value = false
  await nextTick()
  const video = player.value
  if (video.error) video.load()
  if (video.getBoundingClientRect().top < 64) video.scrollIntoView({ block: 'center' })
  video.play().catch(() => {
    failed.value = Boolean(video.error)
  })
}
</script>

<main class="screening">
  <div class="film">
    <button v-if="!started" type="button" class="poster" :aria-label="'播放' + current.title" @click="select(current)">
      <img :src="withBase('/videos/' + current.id + '.jpg')" width="648" height="1152" alt="">
    </button>
    <video
      v-else
      ref="player"
      :src="withBase('/videos/' + current.id + '.mp4')"
      :poster="withBase('/videos/' + current.id + '.jpg')"
      :aria-label="current.title"
      width="1080"
      height="1920"
      controls playsinline
      @error="failed = true"
    ></video>
    <p v-if="failed" role="status">暂时无法播放，可下载视频后观看。</p>
  </div>
  <div class="playlist">
    <h1>视频介绍</h1>
    <ul>
      <li v-for="film in films" :key="film.id">
        <button
          type="button"
          :aria-current="current.id === film.id ? 'true' : undefined"
          :aria-label="'播放' + film.title + '，' + film.length"
          @click="select(film)"
        >
          <img :src="withBase('/videos/' + film.id + '.jpg')" width="45" height="80" alt="">
          <span>
            <strong>{{ film.title }}</strong>
            <span class="description">{{ film.detail }}</span>
          </span>
          <span class="duration">{{ film.length }}</span>
        </button>
      </li>
    </ul>
    <a class="download" href="https://github.com/Blackn-L/Lullquill/releases/download/v0.1.6/Lullquill_0.1.6_videos.zip">
      下载全部视频（ZIP，38 MB）
    </a>
  </div>
</main>

<style scoped>
.screening {
  display: grid;
  align-items: center;
  grid-template-columns: auto minmax(0, 1fr);
  gap: clamp(24px, 5vw, 72px);
  width: min(100% - 48px, 960px);
  margin: clamp(24px, 5vh, 60px) auto;
}
.film {
  width: min(39vw, 43vh, 400px);
}
.poster {
  position: relative;
  overflow: hidden;
  cursor: pointer;
}
.poster::before, .poster::after {
  content: '';
  position: absolute;
  inset: 0;
  margin: auto;
  width: 0;
  height: 0;
}
.poster::before {
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background: rgb(9 21 24 / 72%);
  box-shadow: 0 0 0 1px rgb(255 255 255 / 40%);
}
.poster:hover::before {
  background: rgb(9 21 24 / 90%);
}
.poster::after {
  border: solid transparent;
  border-width: 12px 0 12px 19px;
  border-left-color: white;
  transform: translateX(2px);
}
.poster,
.film video {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 9 / 16;
  background: #142422;
  border-radius: 12px;
}
.film p {
  margin-top: 8px;
  font-size: 14px;
}
.playlist h1 {
  margin: 0 0 24px 14px;
  font-size: clamp(28px, 3.2vw, 38px);
  line-height: 1.25;
  font-weight: 650;
}
.playlist ul {
  display: grid;
  gap: 4px;
  padding: 0;
  list-style: none;
}
.playlist button {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 16px;
  width: 100%;
  padding: 12px 14px;
  border-radius: 9px;
  text-align: left;
}
.playlist button:hover {
  background: var(--vp-c-bg-alt);
}
.playlist button[aria-current] {
  background: var(--vp-c-default-soft);
}
.poster:focus-visible,
.playlist button:focus-visible,
.download:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.playlist img {
  border-radius: 4px;
}
.playlist strong {
  display: block;
  font-size: 17px;
  line-height: 1.5;
}
.description,
.duration {
  color: var(--vp-c-text-2);
  font-size: 14px;
  line-height: 1.55;
}
.description {
  display: block;
  margin-top: 4px;
}
.duration {
  font-variant-numeric: tabular-nums;
}
.download {
  display: inline-block;
  margin: 22px 0 0 14px;
  color: var(--vp-c-brand-1);
  font-size: 14px;
  font-weight: 500;
}
.download:hover {
  text-decoration: underline;
}
@media (max-width: 720px) {
  .screening {
    grid-template-columns: 1fr;
    width: min(100% - 24px, 480px);
    margin-block: 18px 32px;
    gap: 20px;
  }
  .film {
    justify-self: center;
    width: min(100%, 310px);
    width: min(100%, clamp(224px, 34svh, 310px));
  }
  .playlist h1 {
    margin: 0 0 10px 10px;
    font-size: 22px;
  }
  .playlist button {
    padding: 9px 10px;
    gap: 12px;
  }
  .playlist img {
    width: 36px;
    height: 64px;
  }
  .playlist strong {
    font-size: 16px;
  }
  .description {
    font-size: 13px;
  }
}
</style>
