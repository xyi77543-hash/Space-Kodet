import { storage, toast } from '@kodet/core';
import { defineApp, Page, Content, Info, Host } from '@kodet/content';

const app = defineApp({ config: { searchMode: 'fixed' } });
const books = [
  { id: 'mountain', name: '山间来信', desc: '一个离线阅读示例' },
  { id: 'sea', name: '海边日记', desc: '另一个离线阅读示例' },
];

const readChapter = ctx => Info.book({
  content: `${ctx.item.name}\n\n这里是第一段。\n\n这里是第二段。`,
});
const bookDetail = app.api('book', ctx => {
  const book = books.find(item => item.id === ctx.params.bookId);
  if (!book) throw new Error('作品不存在');
  return Content.create({
    id: book.id, kind: 'book_text', name: book.name, desc: book.desc,
    info: ['作者：示例作者'],
    catalog: [{ id: 'main', name: '正文', items: [
      { id: `${book.id}/1`, name: '第一章', load: readChapter },
      { id: `${book.id}/2`, name: '第二章', load: readChapter },
    ] }],
  });
});

function renderBooks(items) {
  return Page.create().blocks(b => {
    if (items.length === 0) {
      b.text('没有找到作品');
      return;
    }
    const list = b.list({ style: 'info_tile' });
    for (const item of items) {
      list.item({
        id: item.id,
        name: item.name,
        desc: item.desc,
        onClick: Host.openDetail(bookDetail, { bookId: item.id }),
      });
    }
  });
}

app.onInit(async () => {
  if (await storage.get('welcomeSeen') === undefined) {
    await storage.set('welcomeSeen', false);
  }
});

app.onError(({ error }) => {
  console.error(error.code, error.message, error.stack ?? '');
});

app.home('home', '书库').initial(true).load(() => {
  return renderBooks(books).blocks(b => {
    b.entry({ name: '设置', onClick: Host.openPage('settings') });
    b.entry({ name: '搜索作品', onClick: Host.openSearch() });
  });
});

app.search('books', '小说').load(ctx => {
  return renderBooks(books.filter(item => item.name.includes(ctx.keyword)));
});

app.page('settings', '设置').load(() => {
  return Page.create().blocks(b => {
    b.switch({
      id: 'welcome',
      name: '显示欢迎提示',
      defaultValue: false,
      persist: 'welcomeSeen',
      onChange: async ctx => {
        await toast.show(ctx.value ? '已开启' : '已关闭');
      },
    });
  });
});
