import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import TaskThread from './TaskThread.jsx';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }));

const item = (id, title, over = {}) => ({ id, title, task: { id, title }, where: 'inbox', date: '', isSelf: id === 'a', ...over });
const draw = (items) => renderToStaticMarkup(<TaskThread thread={{ items, open: 1, more: 0 }} backlinks={[{ task: { id: 'b' }, title: 'B' }]} />);

describe('two linked tasks', () => {
  it('are "Linked from", as before', () => expect(draw([item('a', 'A'), item('b', 'B')])).toContain('data-task-backlinks'));
  it('are listed when they are the halves of a split task', () => {
    const html = draw([item('a', 'Paper (1/2)'), item('b', 'Paper (2/2)', { task: { id: 'b', completed: true } })]);
    expect(html).toContain('data-task-thread');
    expect(html).toContain('line-through');
  });
});
