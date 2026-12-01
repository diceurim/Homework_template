// 버블 클래스

class Bubble {
  // 생성자 함수의 이름은 항상 constructor()
  constructor(x, y, r) {
    // this 키워드 -> 자기 자신
    this.x = x;
    this.y = y;
    this.r = r;
    this.c = color(random(200), random(200, 255), 255);
    this.body = Bodies.circle(this.x, this.y, this.r, {
      restitution: 0.8,
    });
    Composite.add(engine.world, this.body);
    this.death = false;
  }
  // 메서드 정의
  display() {
    this.pos = this.body.position;

    noFill();
    stroke(this.c);
    circle(this.pos.x, this.pos.y, this.r * 2);
    //circle(this.x, this.y, this.r * 2);
  }

  checkDeath() {
    // || : OR 논리연산자
    // Return 키 위에 있음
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
