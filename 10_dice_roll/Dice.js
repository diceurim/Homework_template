// Dice 클래스

class Dice {
  constructor(x, y, r) {
    this.x = x;
    this.y = y;
    this.r = r;

    // 실제 표시 크기
    this.size = this.r * 2;

    // 1~6 중 랜덤 숫자
    this.value = floor(random(1, 7));

    // Matter body
    this.body = Bodies.rectangle(
      this.x,
      this.y,
      this.size,
      this.size,
      {
        restitution: 0.8,
        friction: 0.4,
        frictionAir: 0.003,
        density: 0.0003,

        chamfer: {
          radius: this.r * 0.25,
        },
      }
    );

    Composite.add(engine.world, this.body);

    this.death = false;
  }

  display() {
    this.pos = this.body.position;
    this.angle = this.body.angle;

    push();

    translate(this.pos.x, this.pos.y);
    rotate(this.angle);

    imageMode(CENTER);

    // 현재 주사위 숫자에 해당하는 PNG 표시
    image(
      diceImages[this.value - 1],
      0,
      0,
      this.size,
      this.size
    );

    pop();
  }

  checkDeath() {
    if (
      this.pos.x < -this.r ||
      this.pos.x > width + this.r ||
      this.pos.y < -this.r
    ) {
      this.death = true;
      Composite.remove(engine.world, this.body);
    }
  }
}