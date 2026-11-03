-- 0002: 内置 6 个官方游戏模板元数据（T048 依赖；模板文件与协议 SDK 在 US5 阶段落地）
-- 适用范围（功能分析 §5.8）：数独=仅数学；同义词消消乐=仅语文；其余=数学/语文/英语
INSERT INTO templates (code, name, mode, category, description, rules_md, entry_path, manifest_json, allowed_subjects_json, allowed_grades_json, is_official, status, created_at)
VALUES
  ('quiz-rush',      '选择题闯关',   'quiz',        '答题',    '答对前进，答错扣血提示，进度条 + 结算', '', '/templates/quiz-rush/index.html',
   '{"question_types":["single","judge"],"data":"questions"}', '["math","chinese","english"]', '[]', 1, 'published', datetime('now')),
  ('memory-pairs',   '记忆翻牌配对', 'game-native', '记忆',    '翻牌记忆，术语与释义配对消除，计时排名', '', '/templates/memory-pairs/index.html',
   '{"question_types":["matching","single"],"data":"pairs"}', '["math","chinese","english"]', '[]', 1, 'published', datetime('now')),
  ('sudoku',         '数独',         'game-native', '益智',    '9×9 数独盘面，校验、提示、计时', '', '/templates/sudoku/index.html',
   '{"question_types":["fill"],"data":"puzzles"}', '["math"]', '[]', 1, 'published', datetime('now')),
  ('synonym-crush',  '同义词消消乐', 'game-native', '词汇',    '同义词组点击配对消除，连锁计分', '', '/templates/synonym-crush/index.html',
   '{"question_types":["matching"],"data":"pairs"}', '["chinese"]', '[]', 1, 'published', datetime('now')),
  ('history-monopoly','历史大富翁',  'hybrid',      '棋盘',    '掷骰前进，落格答题，答对得地得分', '', '/templates/history-monopoly/index.html',
   '{"question_types":["single","judge"],"data":"questions"}', '["math","chinese","english"]', '[]', 1, 'published', datetime('now')),
  ('link-link',      '连连看',       'game-native', '配对',    '术语释义两两连线，路径判定，限时', '', '/templates/link-link/index.html',
   '{"question_types":["matching","single"],"data":"pairs"}', '["math","chinese","english"]', '[]', 1, 'published', datetime('now'));
