-- 0007: 题库父子层级（子题库）
-- 单层结构：parent_id 指向主题库（parent_id IS NULL 为主/独立题库）；子题库不能再挂子题库。
-- 语义：生成游戏只能选主题库，选中后抽题池自动并入其全部子题库的题；
-- 子题库可解除关联变成独立主题库（再被单独选择或作为别的题库的子题库）。

ALTER TABLE question_banks ADD COLUMN parent_id INTEGER REFERENCES question_banks(id);
CREATE INDEX ix_banks_parent ON question_banks(parent_id);
