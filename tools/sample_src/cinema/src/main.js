import { toast } from '@kodet/core';
import { defineApp, Page, Content, Info, Host, UI } from '@kodet/content';

const app = defineApp({ searchMode: 'fixed' });

const WORKS = [
  { id: 'interstellar', name: '星际漫游', desc: '一场穿越星海的漫长旅行，演示视频播放、选集与 HLS 线路。', cover: '@res/cover-1.jpg', banner: '@res/banner-1.jpg', score: '9.2', kind: 'movie', tags: ['电影', '科幻'], episodes: [
    { id: 'ep1', name: '正片', url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4' },
    { id: 'ep2', name: '预告（HLS）', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
  ] },
  { id: 'seaside', name: '海边日记', desc: '记录潮起潮落的治愈系短片。', cover: '@res/cover-2.jpg', banner: '@res/banner-2.jpg', score: '8.8', kind: 'doc', tags: ['纪录片'], episodes: [
    { id: 'ep1', name: '第一集', url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4' },
  ] },
  { id: 'night', name: '夜色温柔', desc: '城市夜晚的霓虹与故事。', cover: '@res/cover-3.jpg', score: '8.5', kind: 'tv', tags: ['剧集', '都市'], episodes: [
    { id: 'ep1', name: '第 1 集', url: 'https://media.w3.org/2010/05/sintel/trailer.mp4' },
  ] },
  { id: 'summer', name: '夏日回声', desc: '关于夏天与海风的青春短剧。', cover: '@res/cover-4.jpg', score: '8.1', kind: 'tv', tags: ['剧集', '青春'], episodes: [
    { id: 'ep1', name: '第 1 集', url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4' },
  ] },
  { id: 'mountain', name: '山间来信', desc: '一封寄自山里的信。', cover: '@res/cover-5.jpg', score: '9.0', kind: 'movie', tags: ['电影', '文艺'], episodes: [
    { id: 'ep1', name: '正片', url: 'https://media.w3.org/2010/05/sintel/trailer.mp4' },
  ] },
  { id: 'rain', name: '雨夜列车', desc: '末班列车上的七个人。', cover: '@res/cover-6.jpg', score: '8.7', kind: 'tv', tags: ['剧集', '悬疑'], episodes: [
    { id: 'ep1', name: '第 1 集', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
  ] },
];
const CATS = { all: '全部', movie: '电影', tv: '剧集', doc: '纪录片' };

function findWork(id) { return WORKS.find(w => w.id === id); }

function playEpisode(ctx) {
  const w = findWork(ctx.params.id);
  const ep = w && w.episodes.find(e => e.id === ctx.item.id);
  return Info.video({ url: ep ? ep.url : '', name: ctx.item.name, episode: w ? w.name : '', headers: {} });
}

const videoDetail = app.api('video', ctx => {
  const w = findWork(ctx.params.id);
  if (!w) throw new Error('作品不存在：' + ctx.params.id);
  return Content.create({
    id: w.id, kind: 'video_general', name: w.name, image: w.cover, desc: w.desc, score: w.score,
    info: ['分类：' + w.tags.join(' / '), '清晰度：HD / 4K 演示'],
    actions: [
      { id: 'play-btn', text: '立即播放', onClick: () => Host.openPlayer(videoDetail, { id: w.id }) },
      { id: 'fav-btn', text: '收藏', selected: false, async onClick() {
          const cur = await UI('fav-btn').get();
          await UI('fav-btn').update({ text: cur && cur.selected ? '收藏' : '已收藏', selected: !(cur && cur.selected) });
          await toast.show(cur && cur.selected ? '已取消收藏' : '已加入收藏');
      } },
    ],
    catalog: [{ id: 'main', name: '高清线路', items: w.episodes.map(e => ({ id: e.id, name: e.name, load: playEpisode })) }],
  });
});

function workList(b, list, cols) {
  const l = b.list({ style: 'cover_row', columns: cols || 3, ratio: 'poster' });
  list.forEach(w => {
    l.item({ id: w.id, name: w.name, image: w.cover, label: w.tags[0] || '', onClick: Host.openDetail(videoDetail, { id: w.id }) });
  });
}

app.searchFilter({
  key: 'kind', name: '类型',
  items: [{ name: '全部', value: 'all' }, { name: '电影', value: 'movie' }, { name: '剧集', value: 'tv' }, { name: '纪录片', value: 'doc' }],
  defaultValue: 'all',
});

app.onInit(async () => {});

app.home('home', { title: '星海影院', initial: true, load: () => Page.create().blocks(b => {
  const bn = b.banner({ ratio: 'landscape' });
  WORKS.slice(0, 2).forEach(w => bn.item({ id: w.id, name: w.name, image: w.banner, onClick: Host.openDetail(videoDetail, { id: w.id }) }));
  const tools = b.tools({ style: 'chip' });
  ['movie', 'tv', 'doc'].forEach(k => tools.item({ id: k, name: CATS[k], onClick: Host.openPage('category', { cat: k }) }));
  b.text('## 热门推荐');
  workList(b, WORKS, 3);
  b.entry({ name: '搜索影片', desc: '按片名或简介查找', onClick: Host.openSearch() });
}) });

app.search('search', '搜索').load(ctx => {
  const kw = String(ctx.keyword || '').trim();
  const kind = ctx.searchFilters && ctx.searchFilters.kind ? ctx.searchFilters.kind : 'all';
  const list = WORKS.filter(w => (kind === 'all' || w.kind === kind) && (!kw || w.name.includes(kw) || w.desc.includes(kw)));
  if (!list.length) return Page.create().blocks(b => b.text('没有找到与「' + kw + '」相关的内容'));
  return Page.create().blocks(b => {
    b.text('找到 ' + list.length + ' 部相关影片');
    workList(b, list, 3);
  });
});

app.page('category', {
  title: '分类',
  load: ctx => {
    const cat = ctx.params.cat || 'all';
    const sort = ctx.filters.sort || '热门';
    let list = WORKS.filter(w => cat === 'all' || w.kind === cat);
    if (sort === '评分') list = list.slice().sort((a, b) => Number(b.score) - Number(a.score));
    return Page.create().blocks(b => {
      b.text('## ' + (CATS[cat] || '全部') + ' · ' + sort);
      workList(b, list, 3);
      b.text('共 ' + list.length + ' 部');
    });
  },
}).filter({
  key: 'sort', name: '排序', style: 'chipsRow',
  items: [{ name: '热门', value: '热门' }, { name: '评分', value: '评分' }], defaultValue: '热门',
});

app.onError(({ error }) => { console.error('APP_ERROR', error && error.message); });
