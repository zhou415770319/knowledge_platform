/**
 * 公共 SQL 片段
 *
 * 背景：题库制改造后 games.kp_id = 0（不再绑定知识点），
 * 所有 `JOIN knowledge_points` 的查询会把这类游戏整行过滤掉。
 * 统一用 LEFT JOIN + 本片段回退显示名。
 *
 * 使用前提：查询中出现别名 g（games）与 k（LEFT JOIN 的 knowledge_points）。
 */
export const KP_NAME_SQL = `COALESCE(
        k.name,
        (SELECT GROUP_CONCAT(json_extract(b.value, '$.name'), '、')
           FROM json_each(g.kp_snapshot_json, '$.banks') b),
        json_extract(g.kp_snapshot_json, '$.name'),
        '题库游戏'
      )`

/**
 * 学科回退：知识点制取 knowledge_points.subject，题库制取快照里第一个题库的 subjectCode
 * 使用前提：别名 g（games）与 k（LEFT JOIN 的 knowledge_points）
 */
export const SUBJECT_SQL = `COALESCE(
        k.subject,
        json_extract(g.kp_snapshot_json, '$.banks[0].subjectCode'),
        'other'
      )`
