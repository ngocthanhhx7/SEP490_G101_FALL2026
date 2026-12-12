import { controllerAction } from './controller-action.js';

export function createServicePhotoController(service) {
  const input = (req) => ({
    actor: req.auth,
    serviceId: req.params.serviceId,
    version: req.get('X-Service-Photos-Version'),
    index: req.params.photoIndex,
    role: req.get('X-Service-Photo-Role'),
    alt: req.get('X-Service-Photo-Alt'),
    position: req.get('X-Service-Photo-Position'),
    body: req.body,
    contentType: req.get('Content-Type')?.split(';')[0].toLowerCase()
  });
  const read = (admin) => async (req, res) => {
    const body = await service.read({
      actor: req.auth,
      serviceId: req.params.serviceId,
      digest: req.params.digest,
      admin
    });
    res
      .set({
        'Content-Type': 'image/webp',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': admin ? 'private, no-store' : 'public, max-age=31536000, immutable',
        'Content-Disposition': 'inline; filename="service.webp"'
      })
      .status(200)
      .send(body);
  };
  return {
    upload: controllerAction(200, (req) => service.upload(input(req))),
    remove: controllerAction(200, (req) => service.remove(input(req))),
    read: read(false),
    readAdmin: read(true)
  };
}
