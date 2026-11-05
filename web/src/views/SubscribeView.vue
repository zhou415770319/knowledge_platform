<template>
  <div class="sub-page">
    <div class="sub-head">
      <h1 class="grad-text">订阅账户</h1>
      <p class="sub-desc">订阅后解锁完整能力，支持平台持续更新更多玩法与学科内容。</p>
    </div>

    <div class="plan-grid">
      <!-- 免费版 -->
      <div class="plan-card">
        <div class="plan-tag">基础版</div>
        <div class="plan-price">¥0<span>/永久免费</span></div>
        <ul class="plan-list">
          <li>✓ 默认知识点（数学 1–6 年级）</li>
          <li>✓ 6 种内置玩法模板</li>
          <li>✓ 每月生成游戏次数：20</li>
          <li>✓ 分享链接 / 二维码 / 排行榜</li>
          <li>✓ 错题自动沉淀</li>
        </ul>
        <el-button size="large" class="plan-btn" disabled>当前方案</el-button>
      </div>

      <!-- 订阅版 -->
      <div class="plan-card featured">
        <div class="plan-flag">⭐ 推荐</div>
        <div class="plan-tag">订阅版</div>
        <div class="plan-price grad-text">PRO<span>/订阅制</span></div>
        <ul class="plan-list">
          <li>✓ 全部基础版能力</li>
          <li>✓ 生成次数不限</li>
          <li>✓ AI 智能补题（多供应商配置）</li>
          <li>✓ 自定义知识点投稿优先审核</li>
          <li>✓ 更多玩法模板持续解锁</li>
          <li>✓ 优先技术支持</li>
        </ul>
        <el-button type="primary" size="large" class="plan-btn" @click="pay">
          <span class="pay-label">💳 通过 PayPal 支付订阅</span>
        </el-button>
        <p class="plan-note">点击跳转 PayPal 完成付款，付款后凭订单邮件联系管理员开通。</p>
      </div>
    </div>

    <div class="sub-faq">
      <div class="faq-item">
        <div class="faq-q">Q：支付安全吗？</div>
        <div class="faq-a">付款全程在 PayPal 官方页面完成，平台不接触、不存储任何银行卡信息。</div>
      </div>
      <div class="faq-item">
        <div class="faq-q">Q：付款后多久开通？</div>
        <div class="faq-a">管理员确认订单后即可生效，一般在 24 小时内完成。</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** PayPal 收款链接（NCP Payment） */
const PAYPAL_URL = 'https://www.paypal.com/ncp/payment/LPZGKB6KJVB4Y'

function pay() {
  window.open(PAYPAL_URL, '_blank', 'noopener')
}
</script>

<style scoped>
.sub-page {
  max-width: 980px;
  margin: 0 auto;
  padding: 8px 4px 32px;
}
.sub-head { text-align: center; margin: 18px 0 30px; }
.sub-head h1 {
  margin: 0;
  font-size: 30px;
  font-weight: 800;
  letter-spacing: 1px;
}
.sub-desc {
  margin: 10px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 14px;
}

.plan-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 22px;
}
.plan-card {
  position: relative;
  padding: 26px 26px 22px;
  border-radius: 18px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  display: flex;
  flex-direction: column;
}
html.dark .plan-card {
  background: color-mix(in srgb, var(--el-bg-color) 82%, transparent);
  border-color: color-mix(in srgb, var(--el-color-primary) 22%, transparent);
  backdrop-filter: blur(8px);
}
.plan-card.featured {
  border-color: color-mix(in srgb, var(--el-color-primary) 55%, transparent);
  box-shadow: var(--kp-glow);
}
.plan-flag {
  position: absolute;
  top: -12px;
  right: 18px;
  padding: 3px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: #fff;
  background-image: var(--kp-grad-btn);
  box-shadow: var(--kp-glow);
}
.plan-tag {
  font-size: 15px;
  font-weight: 700;
  color: var(--el-text-color-primary);
}
.plan-price {
  margin: 12px 0 16px;
  font-size: 38px;
  font-weight: 800;
  line-height: 1;
  color: var(--el-text-color-primary);
}
.plan-price span {
  font-size: 13px;
  font-weight: 400;
  color: var(--el-text-color-secondary);
  margin-left: 6px;
}
.plan-list {
  list-style: none;
  margin: 0 0 22px;
  padding: 0;
  display: grid;
  gap: 10px;
  font-size: 14px;
  color: var(--el-text-color-regular);
  flex: 1;
}
.plan-btn { width: 100%; }
.pay-label { font-weight: 700; }
.plan-note {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  text-align: center;
}

.sub-faq {
  margin-top: 34px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.faq-item {
  padding: 16px 18px;
  border-radius: 14px;
  background: var(--el-fill-color-light);
}
.faq-q { font-weight: 700; font-size: 14px; margin-bottom: 6px; color: var(--el-text-color-primary); }
.faq-a { font-size: 13px; color: var(--el-text-color-secondary); line-height: 1.6; }

@media (max-width: 768px) {
  .plan-grid, .sub-faq { grid-template-columns: 1fr; }
}
</style>
