import { test, expect, mock } from 'bun:test';
import { handleGetMessagesSnapshot, handleGetVariablesSnapshot, handleSetChatMessage, mayUseMvu } from './th-helpers';

function makeMessages(specs: Array<{ id?: string; content: string; swipes?: string[]; swipeId?: number; isUser?: boolean; extra?: Record<string, unknown> }>) {
  return specs.map((s, i) => ({
    id: s.id ?? `msg-${i}`,
    chat_id: 'chat-1',
    index_in_chat: i,
    is_user: s.isUser ?? false,
    name: s.isUser ? 'user' : 'char',
    content: s.content,
    send_date: 0,
    swipe_id: s.swipeId ?? 0,
    swipes: s.swipes ?? [s.content],
    swipe_dates: [0],
    extra: s.extra ?? {},
    parent_message_id: null,
    branch_id: null,
    created_at: 0,
    role: (s.isUser ? 'user' : 'assistant') as 'user' | 'assistant',
  }));
}

function makeChatApi(initial: ReturnType<typeof makeMessages>) {
  let messages = initial;
  const updates: Array<{ chatId: string; messageId: string; patch: unknown }> = [];
  return {
    chat: {
      getMessages: async () => messages,
      updateMessage: async (chatId: string, messageId: string, patch: unknown) => {
        updates.push({ chatId, messageId, patch });
        const p = patch as { content?: string; swipe_id?: number; swipes?: string[] };
        messages = messages.map((m) => {
          if (m.id !== messageId) return m;
          const next = { ...m };
          if (Array.isArray(p.swipes)) next.swipes = p.swipes;
          if (typeof p.content === 'string') next.content = p.content;
          if (typeof p.swipe_id === 'number') next.swipe_id = p.swipe_id;
          return next;
        });
      },
    },
    updates,
    getMessages: () => messages,
  } as unknown as {
    chat: import('lumiverse-spindle-types').SpindleAPI['chat'];
    updates: typeof updates;
    getMessages: () => ReturnType<typeof makeMessages>;
  };
}

test('handleGetMessagesSnapshot returns rich shape per message with .message and .swipes', async () => {
  const api = makeChatApi(makeMessages([
    { content: 'greeting', swipes: ['greeting', 'alt1', 'alt2'], swipeId: 0 },
    { content: 'user line', isUser: true },
    { content: 'assistant reply', swipes: ['assistant reply'], swipeId: 0, extra: { reason: 'ok' } },
  ]));
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', api.chat);
  expect(snap.length).toBe(3);
  expect(snap[0]).toEqual({
    id: 'msg-0',
    message_id: 0,
    name: 'char',
    role: 'assistant',
    is_hidden: false,
    message: 'greeting',
    swipe_id: 0,
    swipes: ['greeting', 'alt1', 'alt2'],
    data: {},
    extra: {},
  });
  expect(snap[1].role).toBe('user');
  expect(snap[1].name).toBe('user');
  expect(snap[2].extra).toEqual({ reason: 'ok' });
});

test('handleGetMessagesSnapshot fills swipes with [content] when message has no swipes array', async () => {
  const api = makeChatApi(makeMessages([{ content: 'solo' }]));
  // Simulate a row whose .swipes is empty (some old chats).
  (api.getMessages()[0] as { swipes: string[] }).swipes = [];
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', api.chat);
  expect(snap[0].swipes).toEqual(['solo']);
});

test('handleGetMessagesSnapshot on empty chat returns []', async () => {
  const api = makeChatApi(makeMessages([]));
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', api.chat);
  expect(snap).toEqual([]);
});

function makeCharApi(opts: { characterId?: string; first_mes?: string; alternate_greetings?: string[] }) {
  const seen: { chatsUserId?: unknown; charactersUserId?: unknown } = {};
  return {
    chats: { get: async (_chatId: string, userId?: string) => { seen.chatsUserId = userId; return { character_id: opts.characterId ?? 'char-1' }; } },
    characters: {
      get: async (_characterId: string, userId?: string) => {
        seen.charactersUserId = userId;
        return opts.first_mes === undefined
          ? null
          : { first_mes: opts.first_mes, alternate_greetings: opts.alternate_greetings ?? [] };
      },
    },
    seen,
  } as unknown as {
    chats: import('lumiverse-spindle-types').SpindleAPI['chats'];
    characters: import('lumiverse-spindle-types').SpindleAPI['characters'];
    seen: { chatsUserId?: unknown; charactersUserId?: unknown };
  };
}

test('handleGetMessagesSnapshot populates initial-message swipes from character greetings on a fresh chat', async () => {
  const chatApi = makeChatApi(makeMessages([{ content: 'first greeting', swipes: [] }]));
  const charApi = makeCharApi({ first_mes: 'first greeting', alternate_greetings: ['alt1', 'alt2', 'alt3'] });
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', chatApi.chat, charApi.chats, charApi.characters);
  expect(snap[0].swipes).toEqual(['first greeting', 'alt1', 'alt2', 'alt3']);
  expect(snap[0].swipes.length).toBe(4);
});

test('handleGetMessagesSnapshot propagates userId to chats.get and characters.get', async () => {
  const chatApi = makeChatApi(makeMessages([{ content: 'g', swipes: [] }]));
  const charApi = makeCharApi({ first_mes: 'g', alternate_greetings: ['a1', 'a2'] });
  await handleGetMessagesSnapshot('chat-1', 'user-42', chatApi.chat, charApi.chats, charApi.characters);
  expect(charApi.seen.chatsUserId).toBe('user-42');
  expect(charApi.seen.charactersUserId).toBe('user-42');
});

test('handleGetMessagesSnapshot serves the card greetings as swipes without saving them', async () => {
  const chatApi = makeChatApi(makeMessages([{ content: 'alt2', swipes: [] }]));
  const charApi = makeCharApi({ first_mes: 'first greeting', alternate_greetings: ['alt1', 'alt2', 'alt3'] });
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', chatApi.chat, charApi.chats, charApi.characters);
  expect(snap[0].swipes).toEqual(['first greeting', 'alt1', 'alt2', 'alt3']);
  expect(snap[0].swipe_id).toBe(2);
  // Lumiverse writes message text into the active slot: a saved list would be overwritten.
  expect(chatApi.updates.length).toBe(0);
});


test('handleGetMessagesSnapshot keeps an edited greeting in the active slot', async () => {
  const chatApi = makeChatApi(makeMessages([{ content: 'rendered greeting', swipes: [] }]));
  const charApi = makeCharApi({ first_mes: 'raw {{user}} greeting', alternate_greetings: ['a1', 'a2'] });
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', chatApi.chat, charApi.chats, charApi.characters);
  expect(snap[0].swipes).toEqual(['rendered greeting', 'a1', 'a2']);
  expect(snap[0].swipe_id).toBe(0);
});


test('handleGetMessagesSnapshot does not clobber already-populated initial swipes', async () => {
  const chatApi = makeChatApi(makeMessages([{ content: 'regen A', swipes: ['g0', 'regen A', 'regen B'], swipeId: 1 }]));
  const charApi = makeCharApi({ first_mes: 'g0', alternate_greetings: ['g1', 'g2', 'g3', 'g4'] });
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', chatApi.chat, charApi.chats, charApi.characters);
  expect(snap[0].swipes).toEqual(['g0', 'regen A', 'regen B']);
  expect(chatApi.updates.length).toBe(0);
});

test('handleGetMessagesSnapshot leaves non-initial messages unchanged when deriving greetings', async () => {
  const chatApi = makeChatApi(makeMessages([
    { content: 'greeting', swipes: [] },
    { content: 'reply', swipes: ['reply'] },
  ]));
  const charApi = makeCharApi({ first_mes: 'greeting', alternate_greetings: ['altA', 'altB'] });
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', chatApi.chat, charApi.chats, charApi.characters);
  expect(snap[0].swipes).toEqual(['greeting', 'altA', 'altB']);
  expect(snap[1].swipes).toEqual(['reply']);
});

test('handleSetChatMessage with swipe_id ignores it and sends content-only patch', async () => {
  // opts.swipe_id is intentionally ignored so the native selector and
  // this extension both write slot 0 without corrupting other slots.
  const api = makeChatApi(makeMessages([{ content: 'orig', swipes: ['orig', 'alt'], swipeId: 0 }]));
  await handleSetChatMessage(
    { fieldValues: { message: 'new' }, messageId: 0, opts: { swipe_id: 1 } },
    'chat-1',
    0,
    api.chat,
  );
  expect(api.updates).toEqual([
    { chatId: 'chat-1', messageId: 'msg-0', patch: { content: 'new' } },
  ]);
});

test('handleSetChatMessage with mid-array swipe_id still sends content-only patch', async () => {
  const api = makeChatApi(makeMessages([{ content: 'a', swipes: ['a', 'b', 'c', 'd', 'e'], swipeId: 0 }]));
  await handleSetChatMessage(
    { fieldValues: { message: 'X' }, messageId: 0, opts: { swipe_id: 2 } },
    'chat-1',
    0,
    api.chat,
  );
  expect(api.updates[0].patch).toEqual({ content: 'X' });
});

test('handleSetChatMessage with swipe_id past end still sends content-only patch', async () => {
  const api = makeChatApi(makeMessages([{ content: 'a', swipes: ['a', 'b', 'c'], swipeId: 0 }]));
  await handleSetChatMessage(
    { fieldValues: { message: 'X' }, messageId: 0, opts: { swipe_id: 5 } },
    'chat-1',
    0,
    api.chat,
  );
  expect(api.updates[0].patch).toEqual({ content: 'X' });
});

test('handleSetChatMessage when target.swipes is not an array still sends content-only patch', async () => {
  // target.swipes shape is irrelevant; the patch is always { content }.
  // Test stays to confirm no crash on malformed rows.
  const messages = makeMessages([{ content: 'a' }]);
  (messages[0] as { swipes: unknown }).swipes = undefined;
  const updates: Array<{ chatId: string; messageId: string; patch: unknown }> = [];
  const chat = {
    getMessages: async () => messages,
    updateMessage: async (chatId: string, messageId: string, patch: unknown) => {
      updates.push({ chatId, messageId, patch });
    },
  } as unknown as import('lumiverse-spindle-types').SpindleAPI['chat'];
  await handleSetChatMessage(
    { fieldValues: { message: 'X' }, messageId: 0, opts: { swipe_id: 2 } },
    'chat-1',
    0,
    chat,
  );
  expect(updates[0].patch).toEqual({ content: 'X' });
});

test('handleSetChatMessage without swipe_id omits it from patch', async () => {
  const api = makeChatApi(makeMessages([{ content: 'a' }]));
  await handleSetChatMessage(
    { fieldValues: { message: 'b' }, messageId: 0, opts: {} },
    'chat-1',
    0,
    api.chat,
  );
  expect(api.updates[0].patch).toEqual({ content: 'b' });
});

test('handleSetChatMessage ignores write when message field missing', async () => {
  const restoreWarn = console.warn;
  console.warn = mock(() => {});
  try {
    const api = makeChatApi(makeMessages([{ content: 'a' }]));
    await handleSetChatMessage(
      { fieldValues: {}, messageId: 0, opts: {} },
      'chat-1',
      0,
      api.chat,
    );
    expect(api.updates).toEqual([]);
  } finally {
    console.warn = restoreWarn;
  }
});

test('handleSetChatMessage ignores write on out-of-range message id', async () => {
  const restoreWarn = console.warn;
  console.warn = mock(() => {});
  try {
    const api = makeChatApi(makeMessages([{ content: 'a' }]));
    await handleSetChatMessage(
      { fieldValues: { message: 'x' }, messageId: 5, opts: {} },
      'chat-1',
      0,
      api.chat,
    );
    expect(api.updates).toEqual([]);
  } finally {
    console.warn = restoreWarn;
  }
});

test('handleSetChatMessage skips on empty chat', async () => {
  const restoreWarn = console.warn;
  console.warn = mock(() => {});
  try {
    const api = makeChatApi(makeMessages([]));
    await handleSetChatMessage(
      { fieldValues: { message: 'x' }, messageId: 0, opts: {} },
      'chat-1',
      0,
      api.chat,
    );
    expect(api.updates).toEqual([]);
  } finally {
    console.warn = restoreWarn;
  }
});

test('handleSetChatMessage resolves messageId="0" string to first message', async () => {
  const api = makeChatApi(makeMessages([{ content: 'orig' }]));
  await handleSetChatMessage(
    { fieldValues: { message: 'new' }, messageId: '0', opts: {} },
    'chat-1',
    0,
    api.chat,
  );
  expect(api.updates[0].messageId).toBe('msg-0');
});

test('handleSetChatMessage with negative messageId counts from end', async () => {
  const api = makeChatApi(makeMessages([{ content: 'a' }, { content: 'b' }, { content: 'c' }]));
  await handleSetChatMessage(
    { fieldValues: { message: 'new' }, messageId: -1, opts: {} },
    'chat-1',
    0,
    api.chat,
  );
  expect(api.updates[0].messageId).toBe('msg-2');
});

test('handleGetVariablesSnapshot replays messages and returns the seeded stat_data', async () => {
  const greeting = `<UpdateVariable>
<initvar>
状态:
  校园声望: 100
</initvar>
</UpdateVariable>`;
  const api = makeChatApi(makeMessages([{ content: greeting }]));
  const snap = await handleGetVariablesSnapshot('chat-1', 'user-1', api.chat);
  expect(snap).toEqual({ stat_data: { '状态': { '校园声望': 100 } } });
});

test('handleGetVariablesSnapshot on empty chat returns empty MvuData', async () => {
  const api = makeChatApi(makeMessages([]));
  const snap = await handleGetVariablesSnapshot('chat-1', 'user-1', api.chat);
  expect(snap).toEqual({ stat_data: {} });
});

test('handleGetVariablesSnapshot on messages without <UpdateVariable> returns empty MvuData', async () => {
  const api = makeChatApi(makeMessages([
    { content: 'plain narrative' },
    { content: 'still no variables' },
  ]));
  const snap = await handleGetVariablesSnapshot('chat-1', 'user-1', api.chat);
  expect(snap).toEqual({ stat_data: {} });
});

test('handleGetVariablesSnapshot returns empty MvuData when chat api throws', async () => {
  const restoreWarn = console.warn;
  console.warn = mock(() => {});
  try {
    const throwingChat = {
      getMessages: async () => { throw new Error('db error'); },
    } as unknown as import('lumiverse-spindle-types').SpindleAPI['chat'];
    const snap = await handleGetVariablesSnapshot('chat-1', 'user-1', throwingChat);
    expect(snap).toEqual({ stat_data: {} });
  } finally {
    console.warn = restoreWarn;
  }
});

test('handleGetVariablesSnapshot follows the active swipe (greeting 3 instead of greeting 0)', async () => {
  const greeting0 = `<UpdateVariable>
<initvar>
状态:
  校园声望: 0
</initvar>
</UpdateVariable>`;
  const greeting3 = `<UpdateVariable>
<initvar>
状态:
  校园声望: 420
</initvar>
</UpdateVariable>`;
  // content mirrors swipes[0], but swipe_id points to greeting3 in swipes[1].
  // Snapshot must reflect the active swipe, not the canonical content mirror.
  const api = makeChatApi(makeMessages([
    { content: greeting0, swipes: [greeting0, greeting3], swipeId: 1 },
  ]));
  const snap = await handleGetVariablesSnapshot('chat-1', 'user-1', api.chat);
  expect(snap.stat_data).toEqual({ '状态': { '校园声望': 420 } });
});

test('handleGetVariablesSnapshot replays Queen Bee greeting 0 to full stat_data shape', async () => {
  const greeting = `narrative<UpdateVariable>
<initvar>
世界:
  当前时间: Fall Semester, Saturday 19:45
  当前地点: Greyhounds Main Stadium · ΚΣ VIP Lounge

状态:
  校园声望: 0

兄弟会好感度:
  科尔: 0
  尼科: 0
  杰克斯: 0
  伊利亚: 0
  迪恩: 0
</initvar>
</UpdateVariable>
<StatusPlaceHolderImpl/>`;
  const api = makeChatApi(makeMessages([{ content: greeting }]));
  const snap = await handleGetVariablesSnapshot('chat-1', 'user-1', api.chat);
  expect(snap.stat_data).toEqual({
    '世界': {
      '当前时间': 'Fall Semester, Saturday 19:45',
      '当前地点': 'Greyhounds Main Stadium · ΚΣ VIP Lounge',
    },
    '状态': { '校园声望': 0 },
    '兄弟会好感度': {
      '科尔': 0, '尼科': 0, '杰克斯': 0, '伊利亚': 0, '迪恩': 0,
    },
  });
});

test('handleGetMessagesSnapshot re-derives a stored set of card greetings in SillyTavern numbering', async () => {
  const chatApi = makeChatApi(makeMessages([{ content: 'A', swipes: ['A', 'Home', 'A'] }]));
  const charApi = makeCharApi({ first_mes: '', alternate_greetings: ['Home', 'A'] });
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', chatApi.chat, charApi.chats, charApi.characters);
  expect(snap[0].swipes).toEqual(['Home', 'A']);
  expect(snap[0].swipe_id).toBe(1);
  expect(chatApi.updates.length).toBe(0);
});

test('a greeting id naming a missing card falls back to the chat character', async () => {
  const chatApi = makeChatApi(makeMessages([{ content: 'g', swipes: [], extra: { greeting_character_id: 'gone' } }]));
  const chats = { get: async () => ({ character_id: 'char-1' }) };
  const characters = { get: async (id: string) => (id === 'char-1' ? { first_mes: 'g', alternate_greetings: ['a1'] } : null) };
  const snap = await handleGetMessagesSnapshot(
    'chat-1', 'user-1', chatApi.chat,
    chats as unknown as import('lumiverse-spindle-types').SpindleAPI['chats'],
    characters as unknown as import('lumiverse-spindle-types').SpindleAPI['characters'],
  );
  expect(snap[0].swipes).toEqual(['g', 'a1']);
});

test('message data carries each message\'s MVU variables, {} without MVU', async () => {
  const fakeChars = makeCharApi({ first_mes: 'g' });
  const mvu = makeChatApi(makeMessages([
    { content: '<UpdateVariable><initvar>\nw:\n  day: 1\n</initvar></UpdateVariable>' },
    { content: 'hi', isUser: true },
    { content: "<UpdateVariable><JSONPatch>[{\"op\":\"replace\",\"path\":\"/w/day\",\"value\":2}]</JSONPatch></UpdateVariable>" },
  ]));
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', mvu.chat, fakeChars.chats, fakeChars.characters);
  expect(snap.map((m) => m.data)).toEqual([{ stat_data: { w: { day: 1 } } }, { stat_data: { w: { day: 1 } } }, { stat_data: { w: { day: 2 } } }]);
  const plain = makeChatApi(makeMessages([{ content: 'g' }, { content: 'hello' }]));
  const plainSnap = await handleGetMessagesSnapshot('chat-1', 'user-1', plain.chat, fakeChars.chats, fakeChars.characters);
  expect(plainSnap.map((m) => m.data)).toEqual([{}, {}]);
});

test('chats without MVU markup or an [initvar] entry skip the replay', () => {
  const plain = [{ content: 'hello' }];
  expect(mayUseMvu(plain, null)).toBe(false);
  expect(mayUseMvu([{ content: 'x <UpdateVariable>_.set("a",1);</UpdateVariable>' }], null)).toBe(true);
  expect(mayUseMvu([{ content: '<JSONPatch>[]</JSONPatch>' }], null)).toBe(true);
  const card = { extensions: { character_book: { entries: [{ comment: '[initvar] start' }] } } } as unknown as import('lumiverse-spindle-types').CharacterDTO;
  expect(mayUseMvu(plain, card)).toBe(true);
});

test('handleGetMessagesSnapshot serves a greeting stored with expanded tags as the card wrote it', async () => {
  const chatApi = makeChatApi(makeMessages([{ content: '<Index></Index>', swipes: [] }]));
  const charApi = makeCharApi({ first_mes: '<Index/>', alternate_greetings: ['a1', 'a2'] });
  const snap = await handleGetMessagesSnapshot('chat-1', 'user-1', chatApi.chat, charApi.chats, charApi.characters);
  expect(snap[0].message).toBe('<Index/>');
  expect(snap[0].swipes).toEqual(['<Index/>', 'a1', 'a2']);
  expect(snap[0].swipe_id).toBe(0);
});
