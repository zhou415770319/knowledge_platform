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

        <div class="pay-title">选择支付方式</div>
        <div class="pay-row">
          <button class="pay-btn paypay" @click="payByPaypal">
            <span class="pay-ico">🅿️</span>
            <span>PayPal</span>
          </button>
          <button class="pay-btn wechat" @click="openQr('wechat')">
            <span class="pay-ico">💬</span>
            <span>微信支付</span>
          </button>
          <button class="pay-btn alipay" @click="openQr('alipay')">
            <span class="pay-ico">🔷</span>
            <span>支付宝</span>
          </button>
        </div>
        <p class="plan-note">付款完成后，把付款截图与账号名发给管理员开通（一般 24 小时内）。</p>
      </div>
    </div>

    <div class="sub-faq">
      <div class="faq-item">
        <div class="faq-q">Q：支付安全吗？</div>
        <div class="faq-a">PayPal 全程在官方页面完成；微信 / 支付宝为官方收款码，平台不接触任何银行卡信息。</div>
      </div>
      <div class="faq-item">
        <div class="faq-q">Q：付款后多久开通？</div>
        <div class="faq-a">管理员确认订单后即可生效，一般在 24 小时内完成。</div>
      </div>
    </div>

    <!-- 扫码支付弹窗 -->
    <el-dialog v-model="qrVisible" :title="qrTitle" width="380px" align-center class="qr-dialog">
      <div class="qr-body">
        <template v-if="currentQr">
          <img :src="currentQr" class="qr-img" alt="收款码" />
          <p class="qr-tip">打开{{ qrTitle }}「扫一扫」，或长按保存后从相册识别</p>
        </template>
        <el-empty v-else :image-size="80" description="管理员尚未配置该收款码" />
        <p v-if="pay.note" class="qr-note">{{ pay.note }}</p>
      </div>

      <template v-if="isAdmin" #footer>
        <div class="qr-admin">
          <el-upload
            :auto-upload="false"
            :show-file-list="false"
            accept="image/*"
            :on-change="(f: UploadFile) => onPickFile(f)"
          >
            <el-button size="small" type="primary" plain>
              {{ currentQr ? '更换收款码' : '上传收款码' }}
            </el-button>
          </el-upload>
          <el-button v-if="currentQr" size="small" text type="danger" @click="clearQr">移除</el-button>
          <span class="qr-admin-tip">图片会自动压缩，仅管理员可见此项</span>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, type UploadFile } from 'element-plus'
import { api } from '../lib/api'
import { useAuthStore } from '../stores/auth'

/** PayPal 收款链接（NCP Payment） */
const PAYPAL_URL = 'https://www.paypal.com/ncp/payment/LPZGKB6KJVB4Y'

type PayInfo = { wechat: string | null; alipay: string | null; note: string }
type PayType = 'wechat' | 'alipay'

const auth = useAuthStore()
const isAdmin = computed(() => auth.user?.role === 'admin')

const pay = ref<PayInfo>({ wechat: null, alipay: null, note: '' })
const qrVisible = ref(false)
const payType = ref<PayType>('wechat')

const qrTitle = computed(() => (payType.value === 'wechat' ? '微信' : '支付宝'))
const currentQr = computed(() => (payType.value === 'wechat' ? pay.value.wechat : pay.value.alipay))

async function loadPay() {
  try {
    pay.value = await api.get<PayInfo>('/api/public/pay')
  } catch {
    /* 收款配置读取失败不阻塞页面 */
  }
}

function payByPaypal() {
  window.open(PAYPAL_URL, '_blank', 'noopener')
}

function openQr(type: PayType) {
  payType.value = type
  qrVisible.value = true
}

/** 图片压缩：长边不超过 480px，转 PNG data URL（二维码需要无损） */
async function compress(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const max = 480
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  return canvas.toDataURL('image/png')
}

async function onPickFile(file: UploadFile) {
  if (!file.raw) return
  if (file.raw.size > 5 * 1024 * 1024) {
    ElMessage.warning('请上传 5MB 以内的图片')
    return
  }
  try {
    const dataUrl = await compress(file.raw)
    const body = payType.value === 'wechat' ? { wechat: dataUrl } : { alipay: dataUrl }
    pay.value = await api.put<PayInfo>('/api/admin/pay', body)
    ElMessage.success(`${qrTitle.value}收款码已更新`)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '上传失败')
  }
}

async function clearQr() {
  try {
    const body = payType.value === 'wechat' ? { wechat: null } : { alipay: null }
    pay.value = await api.put<PayInfo>('/api/admin/pay', body)
    ElMessage.success('已移除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '操作失败')
  }
}

onMounted(loadPay)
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
.plan-note {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  text-align: center;
}

/* ---------- 支付方式 ---------- */
.pay-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-secondary);
  margin-bottom: 10px;
}
.pay-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.pay-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 6px;
  border-radius: 12px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-primary);
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color-lighter);
  transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}
.pay-btn:hover { transform: translateY(-2px); }
.pay-ico { font-size: 20px; line-height: 1; }
.paypay:hover {
  border-color: #0070ba;
  box-shadow: 0 0 0 2px color-mix(in srgb, #0070ba 25%, transparent);
}
.wechat:hover {
  border-color: #07c160;
  box-shadow: 0 0 0 2px color-mix(in srgb, #07c160 25%, transparent);
}
.alipay:hover {
  border-color: #1677ff;
  box-shadow: 0 0 0 2px color-mix(in srgb, #1677ff 25%, transparent);
}

/* ---------- 二维码弹窗 ---------- */
.qr-body { text-align: center; }
.qr-img {
  width: 230px;
  height: 230px;
  object-fit: contain;
  border-radius: 12px;
  background: #fff;
  padding: 8px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);
}
.qr-tip {
  margin: 14px 0 0;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.qr-note {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--el-color-primary);
}
.qr-admin {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.qr-admin-tip { font-size: 11px; color: var(--el-text-color-placeholder); }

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
