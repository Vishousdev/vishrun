import { test, expect } from 'bun:test';
import { avatarClasses, avatarRules } from './avatar-css';

test('avatarClasses finds whole avatar class names only', () => {
  expect(avatarClasses('<div class="char-avatar"></div>')).toEqual({ char: true, user: false });
  expect(avatarClasses('<div class="user_avatar avatar"></div>')).toEqual({ char: false, user: true });
  expect(avatarClasses("el.classList.remove('user_avatar')")).toEqual({ char: false, user: true });
  expect(avatarClasses('.vp-user-avatar-row{} .char-avatar-big{}')).toEqual({ char: false, user: false });
});

test('avatarRules styles only the avatars it has', () => {
  expect(avatarRules(null, null)).toBe('');
  expect(avatarRules('blob:c', null)).toBe("<style>.char_avatar,.char-avatar{background-image:url('blob:c')}</style>");
  expect(avatarRules('blob:c', 'blob:u')).toBe(
    "<style>.user_avatar,.user-avatar{background-image:url('blob:u')}.char_avatar,.char-avatar{background-image:url('blob:c')}</style>",
  );
});
