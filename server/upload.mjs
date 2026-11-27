import { createHash } from 'node:crypto';
export function validateUpload(input) {
  const fail = message => { throw Object.assign(new Error(message), { status: 422 }); };
  if (typeof input.data !== 'string' || !input.data || input.data.length > Math.ceil(16 * 1024 * 1024 / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.data)) fail('请上传不超过 16 MB 的图片或视频');
  const bytes = Buffer.from(input.data, 'base64');
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) fail('单个附件不能超过 16 MB');
  let mimetype;
  if (bytes.subarray(0,3).equals(Buffer.from([255,216,255]))) mimetype='image/jpeg';
  else if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) mimetype='image/png';
  else if(/^GIF8[79]a$/.test(bytes.subarray(0,6).toString())) mimetype='image/gif';
  else if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP') mimetype='image/webp';
  else if(bytes.subarray(4,8).toString()==='ftyp'&&['isom','iso2','mp41','mp42','avc1','M4V '].includes(bytes.subarray(8,12).toString())) mimetype='video/mp4';
  else if(bytes.subarray(0,4).equals(Buffer.from([26,69,223,163]))&&bytes.subarray(0,128).includes(Buffer.from('webm'))) mimetype='video/webm';
  if(!mimetype)fail('支持 JPG、PNG、GIF、WebP 图片和 MP4、WebM 视频，请检查文件格式');
  return {mimetype,type:mimetype.startsWith('image/')?'image':'video',data:bytes.toString('base64'),hash:createHash('sha256').update(bytes).digest('hex')};
}
