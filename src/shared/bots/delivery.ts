/** 전달 실패 문구. 메인(전달 서비스)과 화면(입력 보존 판단·줄 표시)이 같은 글자를 쓰도록 한곳에 둔다. */
export const DELIVERY_FAILED_PREFIX = '전달하지 못했습니다';

/** 방의 줄 아래·입력창에 보이는 전달 실패 문구(상태·오류 처리 표). */
export const deliveryFailedMessage = (reason: string): string => `${DELIVERY_FAILED_PREFIX}: ${reason}`;

/** 실패 줄에 사유가 비어 있을 때 쓰는 말. 받는 세션을 찾지 못한 경우가 가장 흔하다. */
export const DELIVERY_UNKNOWN_REASON = '받는 세션이 없습니다';
